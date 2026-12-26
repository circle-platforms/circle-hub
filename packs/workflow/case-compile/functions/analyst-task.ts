// The task of the analysis of one failed run. It answers one question: what kept the device from showing what the author expects in this run, and what has to change in the plan, or why no plan can
// show it. A task of 3.41 had up to 208,000 characters: the log and every session line by line, the plan with the prose of its writer, every manual entry of every command it sends, and all earlier
// plans against each other. Eight analysts took 3 to 29 minutes over it, partly to find out what the material itself had cut. The writer of the next plan had the same run in a sixth of that:
// what was sent and what came back, step by step. The analyst has it in that form too, with the numbers of the lines a conclusion quotes, and what a look-up answers is named with its file.
import { basename } from 'node:path';
import { conditionKind, renderPriorDeviceHistoryLines, type CompileBriefV1 } from './authoring-brief.ts';
import { branchConditionLines, type saidOfLines } from './branch-notes.ts';
import { executorFactLines } from './executor-rules.ts';
import { factLines, HOW_A_ROUND_RUNS, searchedText, withoutPacked, type CheckName, type FailurePacket, type StepName } from './failure-packet.ts';
import { allTold, CELL_RULE, clearedBehind, cutRead, clip, clipMiddle, earlierRoundLines, excerptOf, failuresOf, hadInstead, looksFor, notTaken, numbered, oneLine, OWN_LINES, passLine, saysOf, stepsOf, type Failure, type RunStep } from './last-round.ts';
import { LEADING_PROMPT } from './generated/skills/failure-attribution/attribution/core.ts';
import { scriptLine } from './generated/skills/command-tools/plan-lowering/host-script.ts';
import { replyOwner } from './host-reply.ts';
import { collapseText } from './length-literals.ts';
import { programsOf } from './packet-facts.ts';
import { shortReference } from './plan-defaults.ts';
import { PLAN_FAULT_QUESTION } from './plan-fault.ts';
import { isCutRead, readsSaid, stoodSaid } from './repeat-log.ts';
import { waitNumbers } from './repeat-read.ts';
import { diffPlanSnapshots, MISSING_STEP_TRUNCATION_MSG, OPEN_END, sanitizeTerminalExcerptLine, sessionRows, type PlanText, type PriorRoundRecord } from './rework-history.ts';
import { promptAlone } from './terminal-line.ts';
import { wrapProseLine } from './text.ts';

const COMMAND_CHARS = 1_600, LINE_CHARS = 400, REPLY_CHARS = 1_500, REPLIES_CHARS = 16_000, FAILED_REPLY_CHARS = 9_000, FAILED_REPLIES_CHARS = 24_000, SCRIPT_CHARS = 9_000, SCRIPTS_CHARS = 16_000, CHANGES_CHARS = 1_800, CHANGE_CHARS = 170, REMEDY_CHARS = 420, CONDITION_CHARS = 600, ENTRY_CHARS = 1_400;
type Atom = Pick<CompileBriefV1['materials']['original_case']['atoms'][number], 'atom_id' | 'kind' | 'text'>;
/** The run an analysis is about: its packet, its plan and evidence as an earlier round has them, its log and the sessions as they were returned, by their names. onHost: whether a call goes to the shell of a test host (functions/profile.ts hostShellOf). */
export interface AnalysedRun { packet: FailurePacket; record: PriorRoundRecord; log: string | null; sessions: Readonly<Record<string, { path: string; text: string }>>; asked?: readonly AskedCommand[]; onHost?: (object: string, method: string) => boolean }
/** A device command whose output a failed check read, or that the device did not take: its place in the locked tree, its entries there, whether its words stand in the manual, and where the entries stand. */
export interface AskedCommand { path: string; entries: readonly string[]; manual: boolean; at?: string }
/** A text of the plan that the task names by its file, for the program to write there. */
export interface TextFile { path: string; text: string }
export interface AnalystTaskInput {
  autoid: string; path: readonly string[]; branchNotes?: readonly string[]; atoms: readonly Atom[]; rulings: readonly string[]; round: number; limit: number;
  brief: CompileBriefV1 | null; run: AnalysedRun | null;
  /** What the record of the recomposition says of the lines of the notes for the branches. */
  branch?: ReturnType<typeof saidOfLines>;
  /** Why there is no run to tell of, and what whoever asks for the analysis says of this one. */
  skipped?: string; note?: string;
  rounds: readonly PriorRoundRecord[]; logs: ReadonlyArray<string | null>;
  /** The folder for the texts of the plan that are too long to stand here. */
  texts: string;
  /** How often the very plan of this run ran on this build and what each run read (runsOfThisPlan). */
  ofPlan: readonly string[];
  /** What the plan asks of a device output, tried on those of the compile (outputTrial): a text that none has, how often one stood there, a cell that the executor does not take. */
  tried: readonly string[];
  /** What the other runs of the compile say (deviceSaid), the specifications (specificationSection), what was left on the hosts, and what there is from before the compile. */
  said: readonly string[]; specifications: readonly string[]; left: readonly string[]; before: readonly string[];
  /** What the rules of the executor say that it does by itself (RuntimeContract.facts). */
  executorFacts?: readonly string[];
  /** The files to search, a line each, and the words of the user on this compile. */
  files: readonly string[]; workDir: string; scope: string;
}

/**
 * How the recomposition read an expected result. The writer of the plan has it, and the auditor too since six of six auditors guessed another number than the plan's and sent three good plans back; whoever judges
 * whether a plan does what the author says would guess it as well. What the user decided stands among his rulings.
 */
const readingsOf = ({ brief, rulings }: AnalystTaskInput, atom: Atom): string[] => (atom.kind === 'expectation' ? brief?.materials.prerequisites.from_recompose_states ?? [] : [])
  .filter((row) => row.atom === atom.atom_id && conditionKind(row) === 'settled' && row.reason.trim() !== '' && !rulings.includes(row.reason)).map((row) => `  How another model read it for this build: ${clip(oneLine(row.reason), CONDITION_CHARS)}`);
/** The first entry of a path is the title of the mind map. Without a word on whose it is, analysts of 3.42.1 took one for a sentence of the specification, and two cases were closed as not supported (matrix row 150). */
function toShow(input: AnalystTaskInput, readings: boolean): string[] {
  const { path, branchNotes, atoms, rulings } = input;
  return ['## What the case has to show', ...(path.length ? [`Path${path.length > 1 ? ' in the mind map of the author, its title first' : ''}: ${path.join(' > ')}`] : []), ...(branchNotes ?? []),
    ...atoms.flatMap((atom) => [`- ${atom.atom_id}, ${atom.kind === 'expectation' ? 'expected result' : 'step'}: ${atom.text}`, ...(readings ? readingsOf(input, atom) : [])]),
    ...rulings.map((ruling) => `- Decided by the user: ${oneLine(ruling)}`)];
}
function goal(input: AnalystTaskInput): string[] {
  const { autoid, round, limit, note } = input;
  return [`# Why test case ${autoid} failed in round ${round}${limit >= round ? ` of at most ${limit}` : ''}`, '',
    'What kept the device from showing in this run what the author expects, and what has to change in the plan? Or why can no plan show it?', '',
    ...toShow(input, true), ...(note ? [`- ${note}`] : [])];
}

/** One line of output with its number in the file it stands in. */
interface Row { line: number; text: string }
const rowText = ({ line, text }: Row): string => { const said = withoutPacked(text); return `    ${line} | ${said.length > LINE_CHARS ? `${said.slice(0, LINE_CHARS)}... (the line goes on)` : said}`; };
const sizeOf = (rows: readonly Row[]): number => rows.reduce((sum, row) => sum + rowText(row).length + 1, 0);
/** As much of a reply as the room holds: its beginning and, of a long one, its end, for a program sums up there. */
function shownRows(rows: readonly Row[], room: number): string[] {
  if (sizeOf(rows) <= room) return rows.map(rowText);
  const head: Row[] = [], tail: Row[] = [];
  let left = room * 0.6;
  for (const row of rows) { left -= rowText(row).length + 1; if (left < 0) break; head.push(row); }
  left = room * 0.4;
  for (const row of rows.slice(head.length).reverse()) { left -= rowText(row).length + 1; if (left < 0) break; tail.unshift(row); }
  const gap = rows.slice(head.length, rows.length - tail.length);
  return [...head.map(rowText), ...(gap.length ? [`    ... (not shown: ${linesSaid(gap)})`] : []), ...tail.map(rowText)];
}
/** Where rows stand in their file. */
const linesSaid = (rows: readonly Row[]): string => (rows.length > 1 ? `lines ${rows[0]!.line}-${rows.at(-1)!.line}` : `line ${rows[0]!.line}`);

/** A failed check: what it looks for, and where the log has it. */
function failedLine(failure: Failure, cells: readonly RunStep[], packet: FailurePacket, had: string, notWhole: string | null): string[] {
  const { n, lines, text, step, check, command, late } = failure, logged = packet.failed_checks.find((one) => one.id === `F${n}`);
  const what = notWhole ?? (check ? `step ${step!.own ?? step!.name}, ${saysOf(check)}` : cells.length ? `step ${step?.name ?? cells.map((one) => one.name).join(' or ')}: the executor did not get exactly one cell` : `${JSON.stringify(text)}${command ? `, after ${clipMiddle(command, 120)}` : ''}`);
  return [`- ${what}${had && `: ${had}`} (${logged?.excerpt ?? 'log'} line${lines.length > 1 ? 's' : ''} ${lines.join(', ')})`,
    ...(logged?.check === 'executor_check' && !cells.length && notWhole === null ? [`  It is no check of the plan: the executor records a failure of its own as a check that failed. ${logged.step === null ? 'The part of the log that gives its reason was not returned.' : 'Its reason stands under that line.'}`] : []),
    ...(late === undefined ? [] : [`  It was given the reply to an earlier command of this host (${clip(oneLine(late), 140)}): the readings of the host run one command behind.`])];
}

/** The texts of the plan by the call that needs them first, each whole or by its file. Those whose output a failed check read come first, for the fault of a script stands in its text. */
function scriptParts(run: AnalysedRun, folder: string): { under: Map<number | null, string[]>; files: TextFile[] } {
  const texts = run.record.plan?.texts ?? [], calls = run.packet.failed_checks.flatMap((check) => check.command ?? []), read = new Set(calls.flatMap((call) => programsOf(call, calls, texts)));
  const under = new Map<number | null, string[]>(), files: TextFile[] = [], told = new Map<string, string>();
  let room = SCRIPTS_CHARS;
  const whole = new Set<PlanText>();
  for (const one of [...texts].sort((a, b) => Number(read.has(b)) - Number(read.has(a)))) if (!told.has(one.text) && one.text.length <= Math.min(SCRIPT_CHARS, room) && (read.has(one) || texts.length < 3)) { whole.add(one); told.set(one.text, one.name); room -= one.text.length; }
  for (const one of texts) {
    // Two hosts can have files of one name with other texts.
    const lines = one.text.replace(/\n$/, '').split('\n'), same = told.get(one.text), name = basename(one.name), path = `${folder}/${files.some((file) => basename(file.path) === name) ? `${files.length + 1}-` : ''}${name}`;
    const said = whole.has(one) ? [`    The text of ${one.name}:`, ...lines.map((line, at) => `    ${String(at + 1).padStart(4)}  ${line}`)] : same !== undefined ? [`    ${one.name} has the same text as ${same}`] : [`    The text of ${one.name}, ${lines.length} lines, is in ${path}`];
    if (!whole.has(one) && same === undefined) { files.push({ path, text: one.text }); told.set(one.text, one.name); }
    under.set(one.at, [...(under.get(one.at) ?? []), ...said]);
  }
  return { under, files };
}

/** What the executor says at the beginning of a session of which only the end came back: how much a command printed in all tells whether a long table came whole. */
const LEFT_OUT = /^\((\d+) characters before this line are left out\)/;
/** Lines of a session that are no output of its step: the answer to a file that came over whole, that word, and the rest of a packed file. */
const NO_OUTPUT = new RegExp(`^\\s*FILE_OK\\s*$|${LEFT_OUT.source}|^[A-Za-z0-9+/=]{120,}`);
/** What the executor writes into a session of its own accord, such as that it had to log in again: a word in capitals in brackets, then a sentence. */
const REMARK = /^\[[A-Z]+(?:_[A-Z]+)+\] /;
const STEP_BEGINS = /^\S+ \S+ #{3,}\s+step(\d+):/, RESULT = /#{2,}\s*(?:Success|Fail) Num\s*\d+\s*:/, SENT_TO = /^\S+ \S+ (\S+)\s+executes command: (.*)$/, SENT = / sends command in /;
/** of: the command whose reply this is, where a check on a host was given that of another one. */
interface LogReply { rows: Row[]; of?: string }
/** What the log has of the reply to a step: the text its first check searched. The log prints it under each check, and the sessions of a run do not always hold it. */
function logReplies(log: string, numbers: ReturnType<typeof numbered>): Map<RunStep, LogReply> {
  const rows = log.split(/\r\n|\n|\r/), found = new Map<RunStep, LogReply>(), sent = new Map<string, string[]>();
  let step: RunStep | undefined, host: string | null = null;
  rows.forEach((text, at) => {
    const begins = STEP_BEGINS.exec(text), to = SENT_TO.exec(text);
    // The checks of a step have numbers of their own, which are no step's.
    if (begins) step = numbers.get(Number(begins[1]))?.step ?? step;
    if (to) { host = scriptLine(to[2]!) === null ? to[1]! : null; sent.set(to[1]!, [...(sent.get(to[1]!) ?? []), to[2]!]); } else if (SENT.test(text)) host = null;
    if (!step || found.has(step) || !RESULT.test(text) || isCutRead(text)) return;
    const reply = searchedText(rows, at + 1), owner = host === null ? null : replyOwner(reply.join('\n'), sent.get(host)!);
    found.set(step, { rows: reply.map((said, n) => ({ line: at + 2 + n, text: sanitizeTerminalExcerptLine(said) })).filter((row) => row.text.trim() !== '' && !promptAlone(row.text)), ...(owner?.kind === 'other' ? { of: owner.command } : {}) });
  });
  return found;
}

/** What the executor does of its own between two cases, by its rules (decision 112). Analysts of 3.42.1 spent 12,500 characters of thinking on what an earlier case could have left on the devices, which no line told them. */
const betweenCases = ({ brief }: AnalystTaskInput): string[] => ((own) => (own ? [`- Behind the last step of a case, before the next one begins, the executor clears ${own.objects.join(', ')} with commands of its own. What these do not clear, the plan of the case undoes at its end, with the undo of the product or with one of its own, which nobody has checked. What a call that is no command line has set, such as an import, can stay for the cases after it.`] : []))(brief?.materials.commands_and_manual?.runner_cleanup);

/** The run step by step: what was sent, when, and what came back, each line of output with its number. `head`: the heading of a reader who names no `evidence`. */
function runLines(input: AnalystTaskInput, run: AnalysedRun, head?: string): { lines: string[]; facts: string[]; files: TextFile[] } {
  const { packet, record, log, sessions } = run, evidence = record.deviceEvidence, plan = record.plan, out = [head ?? `## The run: ${packet.verdict.value}`];
  if (packet.verdict.basis) out.push(`What the returns say of this verdict: ${packet.verdict.basis.join('; ')}.`);
  if (evidence?.notExecuted) out.push(`It was not carried out: ${oneLine(evidence.notExecuted.reason)}`);
  const steps = plan ? stepsOf(plan) : [], numbers = numbered(log ?? '', steps), failures = failuresOf(log, steps, numbers), failed = new Set(failures.flatMap((one) => one.check ?? []));
  const cells = steps.filter((step) => step.cell !== null), unread = failures.filter((one) => one.check === null && cells.length > 0 && !isCutRead(one.text)).flatMap((one) => (one.step ? [one.step] : cells));
  if (failures.length) out.push('Checks that failed:', ...failures.flatMap((one) => failedLine(one, cells, packet, hadInstead(one, log, evidence), cutRead(one, log))));
  if (unread.length) out.push(...[...new Set(unread)].map((step) => `  ${step.name} asked for ${step.cell}`), `  ${CELL_RULE}`);
  if (evidence) {
    out.push(...notTaken(evidence).map((text) => `- ${text}`));
    for (const line of evidence.anomalyLines) if (!OWN_LINES.test(line) && line !== passLine(evidence)) out.push(`- A line that counts as a failure: ${clip(oneLine(line), 300)}`);
    if (evidence.passReview) out.push(`- The run counts as failed for this line of ${evidence.passReview.where}: ${clip(oneLine(evidence.passReview.line), 300)}`);
  }
  // Of 40 tasks two said that the run had failed and that no check had, and nothing else: the log of a managed run holds the digests of its lines (matrix row 378).
  if (out.length === 1) out.push('What came back does not say what this verdict rests on: no check is marked as failed there.');
  out.push(...(evidence?.criteria ?? []).map((line) => `- ${line}`));
  for (const { command, names } of packet.rejected) for (const name of names ?? []) out.push(`- In the ${name.in} of ${clip(oneLine(command), 60)} a name has ${name.chars} characters${name.final_dot ? ', without the dot behind it' : ''}: ${name.head}...${name.tail}`);
  if (packet.not_looked_for) out.push(`- Rejected and refused commands: ${packet.not_looked_for}`);
  const idOf = new Map(packet.excerpts.map((one) => [one.source.file, one.id])), logName = idOf.get(packet.checks.counted_from ?? '') ?? 'log', rowsOf = new Map(Object.entries(sessions).map(([name, { path, text }]) => [name, { id: idOf.get(path) ?? name, rows: sessionRows(text) }]));
  const { under, files } = scriptParts(run, input.texts), logRows = (log ?? '').split(/\r\n|\n|\r/), logged = logReplies(log ?? '', numbers);
  const times = new Map([...numbers.values()].map(({ step, began }) => [step.at, began]));
  if (steps.length) {
    const told = log !== null && allTold(log, steps, failures), before: Array<{ step: RunStep; key: string; reply: string[] }> = [], silent = new Map<string, string[]>(), stretches = new Map<string, string>();
    out.push('', `What was sent and what came back, taken from the files of the run by the program. ${evidence ? 'What a step printed stands here whole, unless a line says what is not shown; the files add only the echo of the commands, the prompts and what the executor sent of its own' : 'The sessions do not fit this plan: what no line here shows of an output stands in the files named below'}. ${plan!.isBlocks ? 'A step has the id of its block in the plan' : 'A step has the number its writer knows it by; the steps the program added are left out'}.${times.size ? ' The seconds count from the first step that has one.' : ''} What came back stands under the name of its file, each line behind its number there.`);
    let room = REPLIES_CHARS, roomFailed = FAILED_REPLIES_CHARS;
    const stood = new Set<string>();
    /** Writes rows of a file down, as much of them as a reply may take, and takes that from the room there is: what a failed check read has a room of its own. */
    const put = (id: string, rows: readonly Row[], wide: boolean, most = wide ? FAILED_REPLY_CHARS : REPLY_CHARS): void => {
      const shown = shownRows(rows, Math.min(most, wide ? roomFailed : room)), size = shown.join('\n').length;
      out.push(...shown);
      for (const row of rows) if (shown.includes(rowText(row))) stood.add(`${id}:${row.line}`);
      if (wide) roomFailed = Math.max(0, roomFailed - size); else room = Math.max(0, room - size);
    };
    const placed = steps.map((step) => (evidence ? excerptOf(step, evidence.stepExcerpts, plan!.isBlocks) : undefined));
    const repliesIn = (name: string, some: typeof placed): Array<[number, number]> => some.flatMap((one) => (one?.sessionName === name && one.rows ? [one.rows] : []));
    /** Of a session that came back without its beginning, the last step before the part that was returned, be it one of the program's own: what stands there before the first prompt is the end of its output. */
    const opens = new Map(placed.flatMap((one, n) => (one?.sessionName !== undefined && one.missingNotice === MISSING_STEP_TRUNCATION_MSG ? [[one.sessionName, n] as const] : [])));
    const firstPrompt = (name: string): number => { const { rows } = rowsOf.get(name)!, at = rows.findIndex((row) => LEADING_PROMPT.test(row.text)); return Math.min(at < 0 ? rows.length : at, ...repliesIn(name, placed).map(([from]) => from - 1)); };
    /** What a session has of a step whose reply was not found there: the end of its output, or what stands between the replies of the steps before and after it. Nothing where that is only what was typed. */
    const leftOf = (n: number): { rows: Row[]; ending?: true } => {
      const name = placed[n]?.missingNotice === undefined ? undefined : placed[n]!.sessionName, session = name === undefined ? undefined : rowsOf.get(name), open = name === undefined ? undefined : opens.get(name);
      const given = (from: number, to: number): Row[] => session!.rows.slice(from, to).filter((row) => row.text.trim() !== '' && !NO_OUTPUT.test(row.text));
      if (!session || open !== undefined && n < open) return { rows: [] };
      if (n === open) return { rows: given(0, firstPrompt(name!)), ending: true };
      const rows = given(Math.max(open === undefined ? 0 : firstPrompt(name!), ...repliesIn(name!, placed.slice(0, n)).map(([, to]) => to)), Math.min(session.rows.length, ...repliesIn(name!, placed.slice(n + 1)).map(([from]) => from - 1)));
      return { rows: rows.some((row) => !LEADING_PROMPT.test(row.text)) ? rows : [] };
    };
    const left = steps.map((step, n) => (step.own === null || step.wait || logged.get(step)?.of !== undefined || logged.get(step)?.rows.length ? { rows: [] } : leftOf(n))), fails = (step: RunStep): boolean => step.checks.some((check) => failed.has(check));
    for (const [n, step] of steps.entries()) {
      if (step.own === null) continue;
      const at = times.get(step.at), excerpt = placed[n];
      // A command to a test host stands as it was sent. With its blanks pressed into one, a script that a plan writes line by line had no indentation and looked as if it could not run: 164 of 1,875 such commands have blanks in a row.
      const { object = '', method = '' } = (plan!.isBlocks ? plan!.blocks : plan!.steps)[step.at - 1]!, line = withoutPacked(step.line), what = step.file !== null ? `file ${step.file}` : run.onHost?.(object, method) ? collapseText(line).text : clipMiddle(collapseText(oneLine(line)).text, COMMAND_CHARS);
      out.push(`${step.own}  ${at === undefined ? '' : `${at} s  `}${step.cell !== null ? `a cell of a kept output, ${step.cell}` : step.wait ? 'wait' : `${step.call}: ${what}`}`, ...(under.get(step.at - 1) ?? (step.file === null ? [] : ['    Its text is not here: the plan sent it compressed.'])));
      const session = excerpt?.sessionName === undefined ? undefined : rowsOf.get(excerpt.sessionName);
      // The program has the command of such a step sent again until one output has all that its checks look for (repeat-read.ts).
      const again = excerpt?.again, reads = again?.rows ?? [], stood = again && again.end !== 'found' ? waitNumbers(step.checks.map((check) => ({ ...check, text: check.text || check.quoteText || '' }))) : [];
      if (again && again.sends > 1) out.push(`    ${readsSaid(again)}.${session && reads.length > 1 ? ` Those before it stand in ${session.id} ${linesSaid(session.rows.slice(reads[0]![0], reads.at(-2)![1]))}.` : ''}`);
      if (excerpt?.found && excerpt.rows && session) {
        const reply = session.rows.slice(...excerpt.rows).filter((row) => row.text.trim() !== '' && !(step.file !== null && /^FILE_OK$/.test(row.text.trim()))), said = reply.map((row) => row.text), key = `${step.call} ${step.line}`;
        const same = reply.length > 1 ? before.find((one) => one.reply.join('\n') === said.join('\n')) : undefined, had = same ?? before.findLast((one) => one.key === key), fresh = had ? reply.filter((row) => !had.reply.includes(row.text)) : reply;
        // A row that stood there and is gone is what such a run is about: then the reply stands whole.
        const short = had && reply.length > 0 && fresh.length <= reply.length / 2 && had.reply.filter((text) => !said.includes(text)).length <= fresh.length;
        if (short) out.push(`    as at step ${had.step.own}${fresh.length ? ', but for' : ''} (${session.id} ${linesSaid(reply)})`); else if (reply.length) out.push(`    In ${session.id}:`);
        put(session.id, short ? fresh : reply, fails(step) || excerpt.source !== 'plan_step');
        if (excerpt.excerpt?.endsWith(OPEN_END)) out.push(`    ${OPEN_END}`);
        if (reply.length && !same) before.push({ step, key, reply: said });
      } else if (logged.get(step)?.of !== undefined) {
        const { rows, of } = logged.get(step)!;
        out.push(`    The check was given the reply to an earlier command of this host, ${clip(oneLine(of!), 140)}${rows.length ? ` (${logName} ${linesSaid(rows)})` : ''}.`);
      } else if (logged.get(step)?.rows.length) {
        out.push(`    In ${logName}:`);
        put(logName, logged.get(step)!.rows, fails(step));
      } else if (left[n]!.rows.length) {
        // Steps in a row whose replies cannot be told apart have one stretch of the session together, which stands once, with the room of a failed check where one of them has one.
        const { rows, ending } = left[n]!, whose = rowsOf.get(excerpt!.sessionName!)!, id = whose.id, cut = LEFT_OUT.exec(whose.rows[0]!.text)?.[1], stretch = (one: Row | undefined): string => `${id}:${one?.line}`, first = stretches.get(stretch(rows[0])), wide = steps.some((one, at) => fails(one) && placed[at]?.sessionName === excerpt!.sessionName && stretch(left[at]!.rows[0]) === stretch(rows[0]));
        out.push(ending ? `    The beginning of its output was not returned${cut ? ` (${cut} characters of ${id} are left out)` : ''}. The rest, in ${id}:` : first === undefined ? `    Its reply cannot be told apart. Between those of the steps around it stands in ${id}:` : `    Its reply cannot be told apart either: see step ${first}.`);
        if (first === undefined) put(id, rows, wide, wide ? FAILED_REPLY_CHARS / 2 : REPLY_CHARS);
        stretches.set(stretch(rows[0]), first ?? step.own);
      } else if (excerpt?.missingNotice && !step.wait) silent.set(excerpt.missingNotice, [...(silent.get(excerpt.missingNotice) ?? []), step.own]);
      for (const [k, check] of step.checks.entries()) out.push(`    check ${saysOf(check)}: ${failed.has(check) ? 'FAILED' : told ? 'held' : 'not known'}${stood[k] ? `; ${stoodSaid(again!.reads, stood[k]!)}` : ''}`);
    }
    const undo = steps.filter((step) => step.cleanup), sent = (lines: readonly string[]): string => lines.map((line) => clipMiddle(collapseText(oneLine(line)).text, 220)).filter(Boolean).join('; '), undid = sent(undo.map((step) => step.line)), cleared = sent(clearedBehind(log ?? '', undo));
    if (undid) out.push(`At the end the program undid the configuration: ${undid}${cleared && `. Then the executor sent: ${cleared}`}`);
    if (out.some((line) => /\{\{(?:name|domain):\d+\|/.test(line))) out.push('{{name:64|abc}} stands here for a name of exactly 64 characters that begins with abc, {{domain:255|abc}} for a domain name.');
    for (const [why, names] of silent) out.push(`No output is here for ${names.join(', ')}: ${why.replace(/\.$/, '')}.`);
    for (const { id, rows } of rowsOf.values()) for (const row of rows) if (REMARK.test(row.text) && !stood.has(`${id}:${row.line}`)) out.push(`The executor itself wrote in ${id}, line ${row.line}: ${clip(oneLine(row.text), 300)}`);
  }
  else out.push('The plan of this run cannot be read here, so its steps are not told.');
  if (log && !failures.length && !evidence?.stepExcerpts.some((one) => one.found)) { const last = logRows.map((text, n) => ({ line: n + 1, text: sanitizeTerminalExcerptLine(text) })).filter((row) => row.text.trim() !== '').slice(-30); out.push(`No step can be told apart in the log. Its end, in ${logName}:`, ...shownRows(last, 3_000)); }
  out.push(...(under.get(null)?.length ? ['Texts of the plan that no step names:', ...under.get(null)!] : []), HOW_A_ROUND_RUNS[0]!, ...betweenCases(input), ...HOW_A_ROUND_RUNS.slice(1),
    `The whole output of the run: ${packet.excerpts.map((one) => `${one.id} ${one.source.file} (${one.source.lines} lines${one.cut ? ', without its beginning' : ''})`).join('; ')}.${head === undefined ? ' `evidence` names lines of these files.' : ''}${packet.plan ? ` The plan as it was sent: ${packet.plan.source.file}.` : ''}`);
  if (packet.unknown.length) out.push(...packet.unknown.map((line) => `Not established: ${line}`));
  const nameOf: StepName = (number) => { const step = steps.find((one) => String(one.at) === /(\d+)\]$/.exec(number)?.[1]); return step ? { name: `step ${step.own ?? step.name}`, at: times.get(step.at) } : { name: number }; };
  const checkOf: CheckName = (id) => { const one = failures.find(({ n }) => `F${n}` === id); return one?.check ? looksFor(one.check) : JSON.stringify(one?.text); };
  return { lines: out, facts: factLines(packet, nameOf, checkOf), files };
}

/**
 * A line of the comparison of two plans, its steps by the names they have in the list above. It counts them as they were sent, the program's own among them: a call was 47 there that the list has as 27. The
 * numbers of the plan before say nothing to a reader who has only this one.
 */
export function changeLine(line: string, steps: readonly RunStep[]): string {
  // A block bears its name in its line, and a moved one is named by its place alone.
  const now = (text: string): string => text.replace(/^\[(block )?(?:\d+-)?(\d+)\](?: |$)/, (all: string, block: string | undefined, at: string) => { const own = steps[Number(at) - 1]?.own; return own && !(block && all.endsWith(' ')) ? `step ${own}: ` : ''; }), before = (text: string): string => text.replace(/^\[(?:block )?[\d-]+\] /, '');
  const [, what, rest] = /^(\S+ \w+: )(.*)$/s.exec(line) ?? [];
  if (what === undefined) return line;
  const [first, second] = rest!.split('  ==>  ');
  return second === undefined ? what + (what.startsWith('+') ? now(first!) : before(first!)) : `${what}${before(first!)}  ==>  ${now(second).replace(/: $/, '')}`;
}

/** What the plan of this run changed against the one of the round before, and what the analysis of that round had proposed: where its cause was changed and the same answer came back, it was not the cause. */
function lastChange({ rounds, run, round }: AnalystTaskInput): string[] {
  const last = rounds.at(-1), plan = run?.record.plan;
  if (!last) return [];
  const remedy = last.attribution?.remedy ? [`The analysis of round ${last.round} proposed (a model's judgement that nobody has confirmed): ${clip(oneLine(last.attribution.remedy), REMEDY_CHARS)}`] : [];
  if (!last.plan || !plan) return remedy;
  const diff = diffPlanSnapshots(last.plan, plan, last.round, round);
  if (diff.unchanged) return [...remedy, `The plan of this run is that of round ${last.round}, unchanged.`];
  const short = (line: string): string => line.split('  ==>  ').map((part) => clipMiddle(oneLine(part), CHANGE_CHARS)).join('  ==>  '), kept: string[] = [];
  // A check that moved to another step stands there as removed and as added: what the failed checks look for is told above.
  const steps = stepsOf(plan), lines = diff.lines.filter((line) => !/^\S+ \w+: \[expect /.test(line.trim())).map((line) => short(changeLine(line, steps)));
  let room = CHANGES_CHARS;
  for (const line of lines) { room -= line.length + 3; if (room < 0) break; kept.push(line); }
  return [...remedy, ...(lines.length ? [`What the plan of this run changed against that of round ${last.round}, its checks aside:`, ...kept.map((line) => `  ${line}`), ...(kept.length < lines.length ? [`  ... (${lines.length - kept.length} more changes)`] : [])] : [`The plan of this run sends what that of round ${last.round} sent; only checks differ.`])];
}

/**
 * The entries of the commands in question. Without them every analyst looked them up, and one that the manual does not have was looked for up to eight times. Under a heading that promised the manual's text on them the
 * analysts of 3.42.1 looked for it here: a passage of a chapter stands in the manual alone.
 */
function askedCommands({ run }: AnalystTaskInput): string[] {
  const asked = run?.asked ?? [];
  return asked.length ? ['## The commands whose output a failed check read, and those the device did not take', ...(asked.some((one) => one.manual) ? ['These are their own entries, without the passages of the manual on them. "Where to look things up" names the lines of the first of those.'] : []), ...asked.flatMap(({ path, entries, manual, at }) => {
    const rows = entries.flatMap((entry) => entry.split('\n')), kept: string[] = [];
    let room = ENTRY_CHARS;
    for (const row of rows) { if (row.length + 3 > room) break; room -= row.length + 3; kept.push(row); }
    return [`- \`${decodeURIComponent(path.split('/').slice(2).join(' '))}\`${manual ? '' : ' (from the command tree; these words do not stand in the manual)'}:`, ...kept.map((row) => `  ${row}`), ...(kept.length < rows.length ? [`  ... (${rows.length - kept.length} more lines${at ? `, ${at}` : ''})`] : [])];
  })] : [];
}

/**
 * What the recomposition says has to be in place and what it left open. By whom and by when a point is to be settled says nothing here. What a line of the author's note asks to be set up is no row of what the case does not
 * say: it stands with that line, as in the task of a writer.
 */
function conditions({ brief, branch = [] }: AnalystTaskInput): string[] {
  const rows = brief?.materials.prerequisites.from_recompose_states ?? [], open = brief?.materials.original_case.recomposition.unresolved_unknowns ?? [], asked = brief?.materials.prerequisites.from_product_catalog ?? [];
  const setUp = rows.filter((row) => conditionKind(row) === 'to_set_up'), unsettled = rows.filter((row) => conditionKind(row) === 'open');
  const say = (what: string, text: string): string => `- ${what}: ${clip(oneLine(text), CONDITION_CHARS)}`;
  const out = [...setUp.map((row) => say('Has to be set up first', row.reason)), ...asked.map((text) => say('The product catalogue asks for', text)), ...unsettled.map((row) => say('Not settled', row.reason)), ...open.map((text) => say('Left open', oneLine(text).replace(/; owner: [^;)]*(; due: [^;)]*)?\)$/, ')'))), ...branchConditionLines(branch, shortReference)];
  return out.length ? ['## What the recomposition of the case found', 'Another model wrote these sentences before the first plan; nobody has confirmed them.', ...out] : [];
}

/** The devices and hosts that this plan uses on the subnets of a device under test, and those without a way back from it. */
function hosts({ brief, run }: AnalystTaskInput): string[] {
  const facts = brief?.materials.bed_facts, text = (run?.record.plan ? stepsOf(run.record.plan) : []).map((step) => `${step.call} ${step.line}`).join('\n').toLowerCase();
  if (!facts || facts.facts_status === 'manifest_unavailable' || !text) return [];
  const used = (one: { device: string; address: string }): boolean => text.includes(one.address.toLowerCase()) || text.includes(one.device.toLowerCase()), tested = facts.segments.filter((segment) => segment.members.some((one) => one.type === 'load-balancer'));
  const rows = tested.flatMap((segment) => { const members = segment.members.filter((one) => one.type === 'load-balancer' ? text.includes(one.address.toLowerCase()) : used(one)); return members.length > 1 ? [`- ${segment.subnet}: ${members.map((one) => `${one.device} ${one.address}`).join(', ')}`] : []; });
  const direct = new Set(tested.flatMap((segment) => segment.members.map((one) => one.device))), away = [...new Set(facts.segments.flatMap((segment) => segment.members.filter((one) => used(one) && !direct.has(one.device)).map((one) => `${one.device} ${one.address}`)))];
  return rows.length || away.length ? ['## The hosts of this plan', ...(rows.length ? ['On a subnet with the device, so that both reach each other directly:', ...rows] : []), ...(away.length ? [`On no subnet of the device: ${away.join(', ')}. The inventory states no route between them and the device, and the device cannot answer them without a route back.`] : [])] : [];
}

const wrapped = (lines: readonly string[]): string => lines.join('\n').split('\n').flatMap((line) => wrapProseLine('', line)).join('\n');
const RUNS_OF_PLAN = '## The runs of this plan';
/**
 * The task of the last question on a plan before its case ends as a defect of the device (plan-fault.ts): the run in the form that an analyst has it, the other runs of the same plan (`runs`, planRunsTold of same-plan.ts), and the documents. Whoever answers
 * is told nothing of what an analysis found, nor how a model read an expected result, nor what the runs of other cases say.
 */
export function renderPlanFaultTask(input: AnalystTaskInput, runs: { lines: readonly string[]; told: string }): { text: string; files: TextFile[] } {
  const { run, autoid } = input, told = run ? runLines(input, run, runs.told) : { lines: ['## The run', `Not attached: ${input.skipped ?? 'nothing of it can be read here'}.`], files: [] };
  const sections = [[`# The plan of test case ${autoid}`, '', PLAN_FAULT_QUESTION, '', ...toShow(input, false), '', RUNS_OF_PLAN, ...runs.lines], told.lines, executorFactLines(input.executorFacts), askedCommands(input), input.specifications, hosts(input),
    ['## Where to look things up', `Relative paths start at ${input.workDir}.`, ...input.files.map((line) => `- ${line}`)]];
  return { text: sections.filter((lines) => lines.some(Boolean)).map((lines) => (lines === told.lines ? lines.join('\n') : wrapped(lines))).join('\n\n') + '\n', files: told.files };
}

/**
 * What a task of the last question shows of the plan and of its runs, out of its text. A line that somebody quotes as it stands there is one of the plan or of an output, in whatever form the task has it: with the number of a script line before it, a
 * long name as the length placeholder it is shown by, a check in words.
 */
export function runsShown(task: string): string {
  const at = task.indexOf(`\n${RUNS_OF_PLAN}\n`);
  return at < 0 ? '' : task.slice(at + 1).split(/\n\n(?=## )/).slice(0, 2).join('\n');
}

export function renderAnalystTask(input: AnalystTaskInput): { text: string; files: TextFile[] } {
  const { run, brief } = input, told = run ? runLines(input, run) : { lines: ['## The run', `Not attached: ${input.skipped ?? 'nothing of it can be read here'}.`], facts: [], files: [] }, history = brief?.prior_device_history;
  const earlier = earlierRoundLines(input.rounds, input.logs), tried = input.tried.length ? ['### What the plan asks of an output, tried on those of this compile so far, this run included', ...input.tried.map((line) => `- ${line}`)] : [], computed = [...input.ofPlan, ...told.facts.slice(1), ...tried];
  const sections = [goal(input), told.lines, executorFactLines(input.executorFacts), computed.length ? ['## What the program computed from this run', ...computed] : [], input.said, earlier.length ? [...earlier, ...lastChange(input)] : [],
    history?.status === 'available' && history.entries.some((entry) => entry.verdict === 'pass') ? ['## Runs of this case before this compile', ...renderPriorDeviceHistoryLines(history)] : [], askedCommands(input), input.specifications, conditions(input), hosts(input), input.left, input.before,
    ['## Where to look things up', `Relative paths start at ${input.workDir}.`, ...input.files.map((line) => `- ${line}`)]];
  // Lines of output and of a script stand as they are, for a conclusion names them by their numbers; and so do the words of the user.
  return { text: [...sections.filter((lines) => lines.some(Boolean)).map((lines) => (lines === told.lines ? lines.join('\n') : wrapped(lines))), ...(input.scope.trim() ? [`## What the user asked for, word for word\n${input.scope.trim()}`] : [])].join('\n\n') + '\n', files: told.files };
}
