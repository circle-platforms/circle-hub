// The runs of one compile as its work folder holds them: every case, every round, each step in its order with the command that was sent and what was answered.
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { commandPath, policyOf, type BriefKnowledge, type BriefPolicy } from './authoring-brief.ts';
import { SCOPES } from './compile-schedule.ts';
import { didNotPass, LEADING_PROMPT } from './delivery.ts';
import { otherRulesThan } from './executor-rules.ts';
import { beginningMissing, ofOneStep } from './failure-packet.ts';
import { PART_LEFT_OUT } from './found-count.ts';
import { scriptLine } from './generated/skills/command-tools/plan-lowering/host-script.ts';
import { misreadChecks, replyOwner } from './host-reply.ts';
import { deviceLineOf, hostShellOf } from './profile.ts';
import { callFacts, type CallFacts } from './step-text.ts';
import { commandsAt, looksOf, type AtPlace, type CarriedCommand, type RefusedCommand } from './refused-each-time.ts';
import { isCutRead } from './repeat-log.ts';
import { extractCaseDeviceEvidence, parsePriorPlanSnapshot, sessionRows } from './rework-history.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { asItEnded, MERGE_PREFIX, PLANS_PREFIX, RETURNS_PREFIX, roundDirectories, roundReturns, roundRows } from './round-position.ts';
import { isHostSession } from './session-rejections.ts';
import { readSlots } from './slots.ts';
import { readOwnedRegularFile, writeOwnedRegularFile } from './source-cache.ts';
import { planDataOf } from './subject.ts';
import { promptAlone } from './terminal-line.ts';
import { isRecord } from './text.ts';

export interface RunStep {
  /** The call and the command as they were sent. */
  call: string; command: string;
  /** The answer word for word, empty where none came back. */
  reply: string;
  /** The place of the command in the locked tree, where it goes to a device and only reads. */
  reads?: string;
  /** It was sent to a test host. */
  host?: true;
  /** What its check was given in place of a reply: the answer to another command of that host (host-reply.ts). */
  misread?: string;
  /** The file of the session the answer was read in, where it is not the log of the run. */
  file?: string;
  /** A part of the answer is not in `reply`. */
  cut?: true;
  /** The device ran it and printed nothing, and its executor writes no file of such a step. */
  silent?: true;
}
/**
 * One run of one case. `round` counts the rounds of the compile that reached a device, from 1; `returns` is the directory of its device returns and `plan` the file of the plan that ran.
 * A pass whose checks were given the reply of another command says nothing of the plan, and its verdict is inconc here, with `misread`. `beginning_missing`: the log came back without its first steps.
 * `sent`: the lines its plan sends to the devices, without its cleanup, where the plan was read. The steps of a log have those of the runner as well, and the steps of a session have not.
 * `other_rules`: the executor has published other rules since (executor-rules.ts). `commands`: what the run says of the commands of its plan, at each place of the locked tree (refused-each-time.ts).
 */
export interface CaseRun { case: string; round: number; verdict: string; returns: string; plan: string; log: string; steps: readonly RunStep[]; sent?: readonly string[]; commands?: AtPlace[]; misread?: true; beginning_missing?: true; other_rules?: true }
/** One answer of a device to a command that only reads: the command as it was sent, the answer line by line, and the file it stands in. */
export interface PastOutput { case: string; round: number; verdict: string; command: string; lines: string[]; log: string }

/**
 * What the devices answered to the command at this place of the tree, in every run, newest first. A runner that logs its commands prints an answer only where a check read it. Its other
 * answers are known from the runs whose sessions came back, which are those that did not pass.
 */
export const pastOutputs = (runs: readonly CaseRun[], place: string): PastOutput[] => runs.flatMap((run) => run.steps.flatMap((step) =>
  (step.reads !== place || step.reply === '' ? [] : [{ case: run.case, round: run.round, verdict: run.verdict, command: step.command, lines: step.reply.split('\n'), log: step.file ?? run.log }])));

/** Whether a run sent this command and every answer to it was empty. Where the command is not among the steps nothing is known of it. */
export const printedNothing = (steps: readonly RunStep[] | null | undefined, command: string): boolean => {
  const answers = steps?.filter((step) => step.command.trim() === command.trim()) ?? [];
  return answers.length > 0 && answers.every((step) => step.reply.trim() === '' && step.misread === undefined);
};

/** Whether the log of a run that passed shows nothing of what its plan asks: `absences` are the commands whose output is only checked for an absent text, which an empty output passes too. */
export function passShowsNothing(log: string, absences: readonly string[]): boolean {
  const steps = stepsOfLog(log);
  return absences.some((command) => printedNothing(steps, command));
}

const STAMP = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d ?/, SENT = /^(\S+)(?: - sends command in (\w+)|\s+executes command)\s*:\s*(.*)$/, SEARCHED = /^#{2,}\s*(?:Success|Fail) Num .*\bin\s*:\s*$/;
/**
 * The steps of a runner log that names its commands, in the order they were sent. The log prints an answer under each check that searched it, whole every time, and says nothing of an
 * answer no check read. What a check on a host was given of another command (host-reply.ts) is no answer of this one. A managed runner logs no command: null, and the sessions are read instead.
 */
export function stepsOfLog(text: string): RunStep[] | null {
  const steps: RunStep[] = [], toHost = new Map<string, string[]>();
  let answers: string[][] = [], into: string[] | null = null, printed: string[][] = [];
  const close = (): void => {
    const step = steps.at(-1), k = answers.findIndex((one) => one.length);
    if (step && k >= 0) {
      const owner = step.host && scriptLine(step.command) === null ? replyOwner(printed[k]!.join('\n'), toHost.get(step.call)!).kind : 'own';
      if (owner === 'other' || owner === 'none') step.misread = answers[k]!.join('\n'); else step.reply = answers[k]!.join('\n');
    }
    answers = []; printed = []; into = null;
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(STAMP, '').trimEnd(), sent = SENT.exec(line);
    if (sent) { close(); steps.push({ call: sent[2] === undefined ? `host ${sent[1]!}` : `${sent[1]!} in ${sent[2]}`, command: sent[3]!, reply: '', ...(sent[2] === undefined ? { host: true as const } : {}) }); const { call, command } = steps.at(-1)!; toHost.set(call, [...(toHost.get(call) ?? []), command]); continue; }
    if (line.startsWith('##')) {
      // The list of all checks closes the log.
      if (/check point num|end case/.test(line)) break;
      if (SEARCHED.test(line) && steps.length && !isCutRead(line)) { answers.push(into = []); printed.push([]); } else into = null;
      continue;
    }
    if (into !== null) printed.at(-1)!.push(line);
    if (into !== null && line.trim() !== '' && line.trim() !== steps.at(-1)!.command.trim() && !promptAlone(line)) into.push(line);
  }
  close();
  return steps.length ? steps : null;
}

/** Gives the place of a command in the locked tree where the policy of the run says that it only reads, and null for any other command. */
export function readPlaces(knowledge: BriefKnowledge | null, policy: BriefPolicy | null): (command: string) => string | null {
  const places = new Map<string, string | null>(), under = (path: string, prefix: string): boolean => path === prefix || path.startsWith(prefix + '/');
  return (command) => {
    if (!places.has(command)) { const path = knowledge === null || policy === null ? null : commandPath(knowledge, command); places.set(command, path !== null && policy!.read_only.some((prefix) => under(path, prefix)) ? path : null); }
    return places.get(command)!;
  };
}

const json = async (path: string): Promise<unknown> => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };
const names = (path: string): Promise<string[]> => readdir(path).catch(() => []);
/** The build that a round was opened for. */
export const buildOf = async (round: string): Promise<unknown> => { const opened = await json(join(round, 'open-compile.json')); return isRecord(opened) ? opened.build : undefined; };

/** The collections of plans that a round merged, the last one first. */
const collectionsOf = async (round: string): Promise<string[]> => { const number = (name: string) => Number(name.slice(PLANS_PREFIX.length)); return (await names(round)).filter((name) => name.startsWith(PLANS_PREFIX) && number(name) > 0).sort((a, b) => number(b) - number(a)).map((name) => join(round, name)); };
const plansOf = async (dir: string): Promise<string[]> => (await names(dir)).filter((one) => one.endsWith('.json'));
/** The plan of an item that a round merged: the last collection of its plans that holds one. The file has the number of the item in that round. */
export async function planIn(round: string, item: string, index: string): Promise<{ file: string; plan: Record<string, unknown> } | null> {
  for (const dir of await collectionsOf(round)) for (const name of new Set([index + '.json', ...await plansOf(dir)])) {
    const file = join(dir, name), plan = await json(file);
    if (isRecord(plan) && plan.item === item) return { file, plan };
  }
  return null;
}
/** The plans of all items that a round merged, by the item, each as planIn finds it, with the text of its file. */
export async function plansIn(round: string): Promise<Map<string, { file: string; text: string }>> {
  const found = new Map<string, { file: string; text: string }>();
  for (const dir of await collectionsOf(round)) for (const name of await plansOf(dir)) {
    const file = join(dir, name), text = await readFile(file, 'utf8').catch(() => ''), plan = ((): unknown => { try { return JSON.parse(text); } catch { return null; } })();
    if (isRecord(plan) && typeof plan.item === 'string' && !found.has(plan.item)) found.set(plan.item, { file, text });
  }
  return found;
}

/** The lines a plan sends to its devices, in their order, those of its cleanup apart, and the texts that it looks for in the answer to each; null where the plan cannot be read. */
function sentToDevices(plan: Record<string, unknown>, onHost: (object: string, method: string) => boolean): { sent: string[]; cleans: string[]; looks: Array<{ line: string; text: string }> } | null {
  const read = readSlots(planDataOf(plan));
  if (!read.ok) return null;
  const texts = looksOf(read.slots), lines = read.slots.steps.flatMap((step, at) => (onHost(step.object, step.method) || typeof step.args[0] !== 'string' ? [] : step.args[0].split('\n').map((line) => ({ line, at, cleanup: step.cleanup === true }))));
  return { sent: lines.filter((one) => !one.cleanup).map(({ line }) => line), cleans: lines.filter((one) => one.cleanup).map(({ line }) => line), looks: lines.flatMap(({ line, at }) => (texts.get(at) ?? []).map((text) => ({ line, text }))) };
}

type Refuses = (answer: string) => boolean;
/** Whether an answer is a refusal, by what the lists of the returns are made from (syntaxRejections and executionRefusals of the failure-attribution skill): a caret alone in a line, and the texts that the rules of the executor declare for a command that was not carried out. */
function refusalsBy(contract: unknown): Refuses {
  const declared = isRecord(contract) && isRecord(contract.exec_failure_markers) ? contract.exec_failure_markers.lines : undefined, markers = Array.isArray(declared) ? declared.filter((line): line is string => typeof line === 'string' && line !== '') : [];
  return (answer) => markers.some((marker) => answer.includes(marker)) || answer.split('\n').some((line) => { const sign = line.trim(); return sign.length <= 3 && sign.includes('^'); });
}
/** The commands that the device refused in a run, as its row lists them, without what a test host said and without those that the executor had sent by itself, which is known by the log. The row has no answer to a syntax error: that stands in the session (`answers`). */
function refusedIn(index: unknown, row: Record<string, unknown>, log: string | null, dir: string, answers: readonly Answer[], refuses: Refuses, hosts: ReadonlySet<string>): RefusedCommand[] {
  if (![row.syntax_rejected, row.execution_refused].some((list) => Array.isArray(list) && list.length)) return [];
  const evidence = extractCaseDeviceEvidence({ round: 1, returnsIndex: index, caseIds: new Set([String(row.item)]), sessionTexts: new Map(), logText: log }), sessions = isRecord(row.sessions) ? row.sessions : {};
  const file = (session = ''): string => join(dir, typeof sessions[session] === 'string' ? sessions[session] : typeof row.log === 'string' ? row.log : '');
  const caret = (command: string): string[] => (answers.find((one) => one.command === command && refuses(one.answer))?.answer ?? '').split('\n').map((line) => line.trim()).filter(Boolean);
  // An ordinary output, such as a log, can quote the words of a refusal. The device ends an answer with them.
  const quotes = (command: string, reply: readonly string[]): boolean => { const whole = answers.find((one) => one.command === command && reply.every((line) => one.answer.includes(line.replace(/…$/, '')))); return whole !== undefined && !refuses(whole.answer.trim().split('\n').at(-1)!); };
  return [...(evidence?.syntaxRejected ?? []).flatMap((one) => (one.runner_own ? [] : [{ command: one.command, reply: caret(one.command), syntax: true as const, ...(one.token === undefined ? {} : { token: one.token }), ...(one.prompt ? { prompt: one.prompt } : {}), file: file(one.session) }])),
    ...(evidence?.executionRefused ?? []).flatMap((one) => (one.runner_own || isHostSession(one.session ?? '', hosts) || quotes(one.command, one.reply) ? [] : [{ command: one.command, reply: one.reply, prompt: one.prompt, file: file(one.session), ...(one.echo_cut ? { echo_cut: true as const } : {}) }]))];
}
/** The refusals that the log of a run shows under its checks: a run that passed comes back without sessions and without lists. */
const refusedInLog = (steps: readonly RunStep[], file: string, refuses: Refuses): RefusedCommand[] => steps.filter((step) => !step.host && step.reply !== '' && refuses(step.reply)).map((step) => ({ command: step.command, reply: step.reply.split('\n').map((line) => line.trim()).filter(Boolean), file }));
interface Answer extends CarriedCommand { answer: string }
/** The commands in the session of a device with the answers that stand there to their end, which is the next prompt. Of which step each is, is not asked: where a plan sends one command twice, or to two devices, the steps are not told apart everywhere. */
function answersIn(session: string, file: string): Answer[] {
  const lines = session.replace(/\r/g, '').split('\n'), typed = lines.flatMap((line, at) => { const prompt = LEADING_PROMPT.exec(line)?.[1]; return prompt === undefined ? [] : [{ at, prompt, echo: line.slice(prompt.length) }]; });
  return typed.slice(0, -1).flatMap(({ at, prompt, echo }, n) => {
    // The terminal draws the echo of a long command over. Up to there it is the beginning of it, as in the lists of refusals.
    const cut = echo.search(/[\u0000-\u001f\u007f]/), command = (cut < 0 ? echo : echo.slice(0, cut)).trim(), answer = lines.slice(at + 1, typed[n + 1]!.at).join('\n');
    return command === '' ? [] : [{ command, answer, prompt, file, reply: answer.split('\n').map((line) => line.trim()).filter(Boolean), ...(cut < 0 ? {} : { echo_cut: true as const }) }];
  });
}
/** Whether an answer shows its command carried out. Of one that the executor handed back in part nothing is known: the refusal may be what is not there. */
const carries = (answer: string, refuses: Refuses): boolean => !refuses(answer) && !PART_LEFT_OUT.test(answer);
/** The commands of a run whose steps show an answer to its end that is no refusal: what the log has under a check, what an executor wrote into a file of the one step, and what printed nothing where it writes no file of that. */
const carriedBy = (steps: readonly RunStep[], textOf: (file: string) => string, log: string, refuses: Refuses): CarriedCommand[] => steps.filter((step) => !step.host && (step.silent || (step.file === undefined ? step.reply !== '' && carries(step.reply, refuses) : ofOneStep(step.file) && carries(textOf(step.file), refuses)))).map((step) => ({ command: step.command, reply: step.reply.split('\n').map((line) => line.trim()).filter(Boolean), file: step.file ?? log }));

/** The passes of each case that do not count, by their returns (pipeline.ts, renew): a writer who was told of one would hand in its plan again. */
const passesOff = (state: { cases: unknown[] }): Map<string, string[]> => new Map(state.cases.filter(isRecord).flatMap((c) => (Array.isArray(c.passes_off) ? [[String(c.autoid), c.passes_off.map(String)] as const] : [])));

/** The states of the compile in a work folder, its own and those of its later scopes, each with the directories of its rounds, oldest first. */
async function statesIn(root: string): Promise<Array<{ state: { cases: unknown[] }; rounds: string[] }>> {
  const files = ['pipeline.json', ...(await names(join(root, SCOPES))).map((name) => join(SCOPES, name, 'pipeline.json'))], out: Awaited<ReturnType<typeof statesIn>> = [];
  for (const file of files) {
    const state = await json(join(root, file));
    if (isRecord(state) && Array.isArray(state.cases) && typeof state.plan_dir === 'string') out.push({ state: { cases: state.cases }, rounds: roundDirectories(state as unknown as Parameters<typeof roundDirectories>[0]) });
  }
  return out;
}
/**
 * The newest run of each case in these rounds, oldest first, that reached a device with the build of the plan run `run`: its verdict and the directory of its returns. A pass whose checks were given the replies of other
 * commands is no pass here either. `aside`: the merge runs that are not asked, for what failed in them is not held against their cases.
 */
export async function newestVerdicts(root: string, rounds: readonly string[], run: string, aside: readonly string[] = []): Promise<Map<string, { verdict: string; returns: string }>> {
  const build = await buildOf(dirname(resolve(root, run))), out = new Map<string, { verdict: string; returns: string }>();
  for (const round of rounds) {
    if (await buildOf(join(root, round)) !== build) continue;
    for (const batch of (await roundReturns(join(root, round)).catch(() => [])).filter((one) => !aside.includes(String(one.index.run)))) for (const job of (batch.index.jobs as unknown[]).filter(isRecord)) for (const row of (Array.isArray(job.rows) ? job.rows : []).filter(isRecord).map((one) => asItEnded(one, batch.index))) {
      // One that another case kept from running says nothing newer.
      if (row.not_executed) continue;
      const log = row.verdict === 'pass' && typeof row.log === 'string' ? await readFile(join(batch.dir, row.log), 'utf8').catch(() => '') : '';
      out.set(String(row.item), { verdict: misreadChecks(log, 'passed').length ? 'inconc' : String(row.verdict ?? ''), returns: relative(root, batch.dir) });
    }
  }
  return out;
}

/** A workbook that a case ran in: the file the compile kept beside the round, by the digest that the job of the run names. */
export interface KeptBook { autoid: string; sha256: string; run: string; job: string; plan_run: string; bytes: Uint8Array }
/**
 * The workbook of the last run in which each of these cases did not pass (lastExecuted of delivery.ts), in rounds that are given newest first. A delivery makes the workbooks of its own runs again from their plans, which holds only under the version of the pack they ran
 * under. A case that has not run since the compile went on under a newer one ended in a file of the version before, and that file still stands beside its round. Without it, or where it is another than the job names,
 * the case has none.
 */
export async function keptBooks(rounds: readonly string[], autoids: readonly string[]): Promise<KeptBook[]> {
  const out: KeptBook[] = [];
  for (const autoid of autoids) for (const round of rounds) {
    const ran = roundRows(await roundReturns(round).catch(() => [])).get(autoid);
    if (ran === undefined || ran.row.not_executed !== undefined || !didNotPass(ran.row)) continue;
    const job = (Array.isArray(ran.index.jobs) ? ran.index.jobs : []).filter(isRecord).findLast((one) => Array.isArray(one.rows) && one.rows.some((row) => isRecord(row) && row.item === autoid));
    if (typeof job?.workbook_sha256 === 'string') for (const name of (await names(round)).filter((one) => one.startsWith(MERGE_PREFIX))) {
      const bytes = await readFile(join(round, name, 'case.xlsx')).catch(() => null);
      if (bytes === null || sha256(bytes) !== job.workbook_sha256) continue;
      out.push({ autoid, sha256: job.workbook_sha256, run: String(ran.index.run ?? ''), job: String(job.job ?? ''), plan_run: String(job.plan_run ?? ''), bytes });
      break;
    }
    break;
  }
  return out;
}

/** A digest of the device returns in a work folder, without the passes that do not count: as long as it is the same, so is what compileRuns reads there. Null where nothing has come back. */
export async function returnsDigest(root: string): Promise<string | null> {
  const found: string[] = [];
  for (const { state, rounds } of await statesIn(root)) {
    for (const [autoid, off] of passesOff(state)) found.push(autoid, ...off);
    for (const round of rounds) for (const name of (await names(join(root, round))).filter((one) => one.startsWith(RETURNS_PREFIX)).sort()) {
      const index = await readFile(join(root, round, name, 'index.json')).catch(() => null);
      if (index !== null) found.push(join(round, name), sha256(index));
    }
  }
  return found.length ? sha256(JSON.stringify(found)) : null;
}

/**
 * Every run of every case of the compile in the work folder `root` that reached a device with the build of the plan run `run`, newest first. `plan` is empty for the cases that are not in
 * `own` where it was not needed. `others: false` reads the runs of those alone.
 */
export async function compileRuns(params: { root: string; run: string; knowledge: BriefKnowledge | null; own?: Pick<ReadonlySet<string>, 'has'>; others?: false }): Promise<{ runs: CaseRun[]; placeOf: (command: string) => string | null }> {
  const { root, knowledge } = params, run = resolve(root, params.run), build = await buildOf(dirname(run)), frozen = await json(join(run, 'run.json')), policy = policyOf(isRecord(frozen) ? frozen.command_policy : undefined);
  const profile = await json(join(run, 'sources', 'profile.json')), calls = { allowed: (isRecord(profile) && Array.isArray(profile.allowed) ? profile.allowed.filter(isRecord) : []) as never }, onHost = hostShellOf(calls), deviceLine = deviceLineOf(calls), facts = callFacts(calls.allowed, isRecord(frozen) ? frozen.command_policy : undefined);
  const placeOf = readPlaces(knowledge, policy), underOther = await otherRulesThan(run), refuses = refusalsBy(await json(join(run, 'sources', 'contract.json'))), hosts = new Set((isRecord(profile) && Array.isArray(profile.hosts) ? profile.hosts : []).filter(isRecord).map((host) => String(host.device).toLowerCase()));
  const places = new Map<string, string | null>(), anyPlace = (command: string): string | null => { if (!places.has(command)) places.set(command, knowledge === null ? null : commandPath(knowledge, command)); return places.get(command)!; };
  const runs: CaseRun[] = [];
  for (const { state, rounds } of await statesIn(root)) {
    const planOf = new Map(state.cases.filter(isRecord).map((c) => [String(c.autoid), isRecord(c.plan) ? { item: String(c.plan.item), index: String(c.plan.index) } : null])), off = passesOff(state);
    let n = 0;
    for (const round of rounds) {
      const returned = await roundReturns(join(root, round)).catch(() => []);
      if (returned.length) n++;
      if (await buildOf(join(root, round)) !== build) continue;
      const other = returned.length > 0 && await underOther(join(root, round));
      for (const batch of returned) {
        const job = (batch.index.jobs as unknown[]).filter(isRecord).findLast((one) => Array.isArray(one.rows))!;
        for (const row of (job.rows as unknown[]).filter(isRecord).map((one) => asItEnded(one, batch.index))) {
          const autoid = String(row.item);
          if (params.others === false && !params.own?.has(autoid) || off.get(autoid)?.includes(relative(root, batch.dir))) continue;
          const known = planOf.get(autoid), sessions = Object.entries(isRecord(row.sessions) ? row.sessions : {});
          const read = (name: unknown): Promise<string | null> => (typeof name === 'string' && name !== '' && !name.split('/').includes('..') ? readFile(join(batch.dir, name), 'utf8').catch(() => null) : Promise.resolve(null));
          const dir = relative(root, batch.dir), log = await read(row.log), logged = stepsOfLog(log ?? ''), ran = known && (params.own?.has(autoid) || sessions.length) ? await planIn(join(root, round), known.item, known.index) : null, texts = new Map<string, { path: string; text: string }>();
          for (const [name, file] of sessions) { const text = await read(file); if (text !== null) texts.set(name, { path: join(dir, String(file)), text }); }
          // The sessions hold every answer, the log only those a check read.
          const steps = sessions.length && ran ? await stepsOfSessions({ index: batch.index, row, log, texts, plan: ran.plan, planRun: typeof job.plan_run === 'string' ? job.plan_run : '', onHost, deviceLine, facts }).catch(() => null) ?? logged : logged;
          const misread = row.verdict === 'pass' && log !== null && misreadChecks(log, 'passed').length > 0, plan = ran ? sentToDevices(ran.plan, onHost) : null, verdict = misread ? 'inconc' : String(row.verdict ?? '');
          const answers = [...texts].flatMap(([name, { path, text }]) => (isHostSession(name, hosts) ? [] : answersIn(text, path))), logFile = typeof row.log === 'string' ? join(dir, row.log) : dir;
          const commands = commandsAt({ passed: verdict === 'pass', sent: plan ? [...plan.sent, ...plan.cleans] : (logged ?? []).filter((step) => !step.host).map((step) => step.command), looks: plan?.looks, refused: [...refusedIn(batch.index, row, log, dir, answers, refuses, hosts), ...(verdict === 'pass' ? refusedInLog(logged ?? [], logFile, refuses) : [])],
            carried: [...answers.filter(({ answer }) => carries(answer, refuses)).map(({ answer: _whole, ...one }) => one), ...carriedBy([...steps ?? [], ...logged ?? []], (path) => [...texts.values()].find((one) => one.path === path)!.text, logFile, refuses)] }, anyPlace);
          if (steps?.length) runs.push({ case: autoid, round: n, verdict, ...(plan ? { sent: plan.sent } : {}), ...(commands.length ? { commands } : {}), ...(misread ? { misread } : {}), ...(steps === logged && beginningMissing(log ?? '') ? { beginning_missing: true as const } : {}), ...(other ? { other_rules: true as const } : {}), returns: dir, plan: ran ? relative(root, ran.file) : '', log: typeof row.log === 'string' ? join(dir, row.log) : '', steps: steps.map((step) => { const place = step.host ? null : placeOf(step.command); return place === null ? step : { ...step, reads: place }; }) });
        }
      }
    }
  }
  return { runs: runs.reverse(), placeOf };
}

const KEPT = { file: 'device-runs.json', schema: 'device-runs@1', bytes: 256 * 1024 * 1024 };
/**
 * Every run compileRuns finds, each with its plan, kept beside the plan run `run` under a key that names the returns and, in `code`, the code they were read with. The tasks of a round are
 * made one after the other, each in a process of its own: reading 775 runs for each of 41 took five minutes. Where `code` is null nothing is kept.
 */
export async function keptRuns(params: { root: string; run: string; knowledge: BriefKnowledge | null; code: string | null }): Promise<CaseRun[]> {
  const { root, run, knowledge, code } = params, file = join(resolve(root, run), KEPT.file), returns = code === null ? null : await returnsDigest(root), key = returns === null ? null : sha256(JSON.stringify([code, returns]));
  if (key !== null) try {
    const kept: unknown = JSON.parse((await readOwnedRegularFile(file, KEPT.bytes))?.toString('utf8') ?? 'null');
    if (isRecord(kept) && kept.schema === KEPT.schema && kept.key === key && Array.isArray(kept.runs)) return kept.runs as CaseRun[];
  } catch { /* Written at this moment for another task. */ }
  const { runs } = await compileRuns({ root, run, knowledge, own: { has: () => true } });
  if (key !== null) await writeOwnedRegularFile(file, JSON.stringify({ schema: KEPT.schema, key, runs })).catch(() => false);
  return runs;
}

async function stepsOfSessions(run: { index: unknown; row: Record<string, unknown>; log: string | null; texts: ReadonlyMap<string, { path: string; text: string }>; plan: Record<string, unknown>; planRun: string; onHost(object: string, method: string): boolean; deviceLine(object: string, method: string): boolean; facts: CallFacts }): Promise<RunStep[] | null> {
  const sessionTexts = run.texts, snapshot = { ...parsePriorPlanSnapshot(run.plan, new Set(), 'the plan that ran'), planRun: run.planRun }, calls = snapshot.isBlocks ? snapshot.blocks : snapshot.steps;
  const evidence = extractCaseDeviceEvidence({ round: 1, returnsIndex: run.index, caseIds: new Set([String(run.row.item)]), sessionTexts, logText: run.log, priorPlan: snapshot, deviceLine: run.deviceLine, facts: run.facts });
  const steps = (evidence?.stepExcerpts ?? []).flatMap((step): RunStep[] => {
    const call = step.label ? calls.find((one, i) => step.label === ('index' in one ? `Step ${one.index}` : `Block ${i + 1} ${one.id}`)) : undefined, file = !step.found || step.sessionName === undefined ? undefined : sessionTexts.get(step.sessionName)?.path;
    // The echo of the command is the first line of an excerpt, and what the program says of it, such as what it left out, stands in brackets on a line of its own.
    const lines = (step.excerpt ?? '').split('\n').slice(1), kept = lines.filter((line) => !/^\.\.\. \(/.test(line)), cut = kept.length < lines.length || kept.some((line) => /\(\d+ characters left out\)/.test(line));
    const own: RunStep = { call: step.call ?? '', command: step.commandText, reply: kept.join('\n'), ...(call && run.onHost(call.object ?? '', call.method ?? '') ? { host: true as const } : {}), ...(file === undefined ? {} : { file }), ...(step.silent && !step.found ? { silent: true as const } : {}), ...(cut ? { cut: true as const } : {}) };
    // The reads before the last one, of a command that was read again.
    const before = step.again?.rows?.slice(0, -1) ?? [], rows = before.length ? sessionRows(sessionTexts.get(step.sessionName!)!.text) : [];
    return [...before.map(([from, to]) => ({ ...own, reply: rows.slice(from, to).map((row) => row.text).join('\n').trim() })), own];
  });
  return steps.length ? steps : null;
}
