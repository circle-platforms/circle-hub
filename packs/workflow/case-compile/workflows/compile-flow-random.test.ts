// Random compiles in which the user adds and takes back, at any moment, a line of scope.md: that the failure of a case is a defect of the device, or a decision on the case in any other words. Several steps read them, each
// at a time of its own, and the stories that are written out hold only a few of the orders these can come in. The devices fail or come to no conclusion, the Hub judges plans wrong and loses sight of a run, the executor
// turns a workbook down, audits send plans back, subagents bring no answer, writes are cut, a launch ends while the Hub has records, the booking runs out and the user books again, the rules of the
// executor are registered anew, and so is the pack, under a compile. In some the devices refuse a command each time, and finished plans that send it go to a writer first.
// Each compile is drawn from its number: RANDOM_COMPILES="<number or first-last> ..." runs others than those that stand here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cutAt, power } from '../testing/power.ts';
import { autoidOf, BOOKING, makeWorld, specificationOf, startArgs } from '../testing/flow-bench.ts';
import { assemble, CLOSING, CONFLICT_CLOSINGS_BEFORE, leftAsUnsupported, leftForConflict, MAX_ROUNDS, neverReachedBed, parseRunJobs, settledDispatch, UNSUPPORTED_CLOSING_BEFORE } from '../functions/delivery.ts';
import { WAITS, type StopKind } from '../functions/stop-words.ts';
import { MAX_WHOLE_RUNS, type WholeRun } from '../functions/whole-run.ts';
import { finalNotes } from '../tools/assemble-delivery.ts';
/** A compile whose booking runs out every 25 commands got on a little with each of 49 launches. One that goes round in circles is still found. */
const LAUNCHES = 100;

interface Case { told_refused?: string[]; finished?: object; again?: object; review?: string[]; k: string; autoid: string; stage: string; excluded?: string; stop_kind?: string; hub_refused?: true; told?: string[]; device_rounds?: number; audit_rounds?: number; unwritten_rounds?: number; defect_ruled?: string[]; ready_sha256?: string; batch?: number; part?: number; after_record?: { waits?: string }; record_accepted?: boolean; plan: { index: string } }
interface Kept { cases?: Case[]; plan_run?: string; plan_dir?: string; open?: string; renewed?: number; volume?: { n: number; result?: string }; whole?: WholeRun; whole_aside?: string[] }
const readJson = (path: string): any => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
const kept = (): Kept => readJson('pipeline.json') ?? {};
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const labelOf = (n: number): string => String(n).padStart(2, '0'), caseOf = (autoid: string): string => labelOf(Number(autoid.slice(-4)) - 1000);
const flagOf = (words: readonly string[], name: string): string => words[words.indexOf(name) + 1]!;
/** Which writer of a case a plan is of. */
const writerOf = (plan: string): number => Number(/written again (\d+)/.exec(plan)?.[1] ?? 1);
const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
/** What a launch may stop for here: nobody answers, nothing can be delivered yet, or a test execution did not reach the devices or has an outcome that nobody knows. */
const CAN_STOP: ReadonlySet<unknown> = new Set(['model_silent', 'case_silent', 'analyses_silent', 'nothing_yet', 'outcome_unknown', 'not_sent']);

// What the author asks for and what the manual says of it. The device refuses the first in the manual's sense; of the second it says nothing; the third is an ordinary conflict, and the fourth is one with a specification.
const ROOT = 'c'.repeat(64), AUTHOR = '配置合成间隔 61', NOT_SUPPORTED = '目前不支持这个取值', RANGE = '间隔只可取 1 到 60', SPECIFIED = '间隔默认 60，更大的值只计数', REFUSED = 'This value is not supported.';
const entryOf = (statement: string) => ({ statement, reference: `tree:${ROOT}/manual/synthetic@${sha256(statement)}` });
type Asked = 'refused' | 'only the manual says so' | 'conflict' | 'a specification' | null;

/** One compile, by its number: what was wrong with it, and what it went through. */
async function compile(seed: number): Promise<{ wrong: string[]; met: Set<string> }> {
  const drawn = (...what: unknown[]): number => parseInt(sha256(JSON.stringify([seed, ...what])).slice(0, 8), 16) / 0xffffffff;
  const of = <T,>(list: readonly T[], ...what: unknown[]): T => list[Math.floor(drawn('of', ...what) * list.length)]!, int = (from: number, to: number, what: string): number => from + Math.floor(drawn(what) * (to - from + 1));
  // In some compiles every test case says what the manual does not allow, and there may be none left that does not wait for the user.
  const every = drawn('all in conflict') < 0.15, n = int(2, every ? 3 : 6, 'cases'), fails = of([0.2, 0.5, 0.7], 'fails'), sentBack = of([0, 0.3], 'sent back'), silent = of([0, 0.2], 'silent'), quotes = of([0, 0.4, 0.7], 'quotes'), often = of([0.1, 0.25, 0.4], 'often');
  const older = seed % 3 === 0, renewals = int(older ? 1 : 0, 2, 'renewals'), cuts = [1, 2, 3].map((launch) => (drawn('cut', launch) < 0.3 ? int(1, 40 + 20 * n, 'cut at ' + launch) : 0));
  // Of the plans of a compile the Hub judges some wrong, some runs judge nothing of a case, and some workbooks come to nothing on the devices.
  const refused = of([0, 0, 0.2, 0.4], 'refused by the Hub'), silentRuns = of([0, 0, 0.15, 0.4], 'no conclusion'), lost = of([0, 0, 0.2], 'lost'), turnedDown = of([0, 0, 0.15], 'turned down'), leaves = of([0, 0, 0.3], 'left as it was');
  const wrong: string[] = [], met = new Set<string>(), all = Array.from({ length: n }, (_, at) => labelOf(at)), last = new Map<string, string>(), runsOf = new Map<string, Array<{ run: string; verdict: string }>>(), counted = new Map<string, number>();
  let version = 1, launch = 0;
  /** Whether the manuals are new too under this version: then a renewal opens a recomposition run as well, and hands the records in again. */
  const manuals = (at: number): boolean => drawn('manuals', at) < 0.4;
  const askedOf = (k: string): Asked => { const asked = every ? 'conflict' : drawn('quotes', k) >= quotes ? null : of(['refused', 'refused', 'only the manual says so', 'conflict'] as const, 'asked', k); return asked === 'conflict' && drawn('specification', k) < 0.6 ? 'a specification' : asked; };
  const causeOf = (k: string): string => every ? 'author_input' : of(['author_input', 'author_input', 'target_side', 'producer_error'], 'cause', k);

  // The user's lines, by the case each stands under, and since when a case has had none. `plain`: a decision that calls nothing a defect of the device.
  let card: Array<{ k: string; words: string; plain?: true }> = [];
  const without = new Set(all), stoodAtStart = new Set<string>(), decidedAtStart = new Map<string, string[]>(), lineFor = (k: string): boolean => card.some((line) => line.k === k && !line.plain);
  /** The decisions on a case that have stood since the command before last: whatever that command did, it could read them. */
  let standing = new Map<string, string[]>();
  const decisionsOn = (k: string): string[] => card.flatMap((line) => (line.k === k && line.plain ? [`用户决定：${line.words}`] : []));
  /** The cases with a line now that calls their failure a defect of the device, and the launch in which the last such line of a case was taken back. */
  const lined = new Set<string>(), tookBack = new Map<string, number>();
  const writeCard = (): void => {
    for (const k of all) if (lineFor(k)) lined.add(k); else { if (lined.delete(k)) tookBack.set(k, launch); without.add(k); stoodAtStart.delete(k); }
    for (const kept of [standing, decidedAtStart]) for (const [k, words] of kept) { const now = decisionsOn(k); kept.set(k, words.filter((one) => now.includes(one))); }
    writeFileSync('scope.md', '# 使用者原话，由主会话记录\n\n整份脑图。\n' + [...Map.groupBy(card, (line) => line.k)].map(([k, lines]) => `\n${headingOf(k)}\n\n${lines.map((line, i) => (line.plain ? `用户决定：${line.words}` : i % 2 ? `- User decision (device defect): ${line.words}` : `用户决定（设备缺陷）：${line.words}`)).join('\n')}\n`).join(''));
  };
  const headingOf = (k: string): string => { const autoid = k === '?' ? '99000000000009999' : autoidOf(Number(k)); return of([`## 用例 ${autoid}`, `## ${autoid}（合成用例）`, `## Case ${autoid}`, `## doc:${k}`], 'heading', k); };
  /** At this moment the user may write a line for a case, whatever became of it, or take one back. */
  function user(moment: string, p = often): void {
    const at = `${moment} ${counted.get(moment) ?? 0}`;
    counted.set(moment, (counted.get(moment) ?? 0) + 1);
    if (launch > 6 || older && version === 1 || drawn('user', at) >= p) return;
    if (card.length && drawn('takes back', at) < 0.45) { const { k, words } = of(card, 'line', at), whole = drawn('all', at) < 0.7; card = card.filter((line) => line.k !== k || !whole && line.words !== words); met.add('a line is taken back'); }
    else {
      const failed = all.filter((k) => last.get(k) === 'fail'), k = of(failed.length && drawn('failed', at) < 0.6 ? failed : [...all, '?'], 'case', at);
      met.add(`a line for a case that ${lineFor(k) ? 'has one' : k === '?' ? 'is not there' : last.get(k) === undefined ? 'has not run' : last.get(k) === 'fail' ? 'failed' : 'passed'}`);
      card.push({ k, words: `合成决定 ${at}`, ...(drawn('plain', at) < 0.4 ? { plain: true } : {}) });
    }
    writeCard();
  }

  // The cases that are out for a ruling, or because they wait for a decision, as the state has had them before each command.
  const out = new Set<string>(), away = new Set<string>(), waitsFor = new Map<string, string>(), unanswered = new Set<string>();
  function look(): void {
    for (const c of kept().cases ?? []) {
      // A finished plan goes back to a writer only for a command that its case has not been told of.
      const told = c.told_refused?.length ?? 0;
      if (!c.finished) wentFor.delete(c.k); else if (!wentFor.has(c.k)) { wentFor.set(c.k, told); met.add('a finished plan goes to a writer first for what came back'); if (told <= (toldOf.get(c.k) ?? 0)) wrong.push(`${c.k} goes to a writer again for what it had been told: ${c.told_refused?.join(', ')}`); }
      toldOf.set(c.k, told);
      for (const [words, what] of [['原来写好的那一份照样测试执行', 'its writer hands it in as it was'], ['改用原来写好的那一份测试执行', 'no writer leaves another, and it runs as it was']] as const) if (c.review?.some((line) => line.endsWith(words))) met.add(`such a plan: ${what}`);
      if (c.stage === 'excluded' && WAITS.has(c.stop_kind as StopKind)) unanswered.add(c.k);
      if (c.record_accepted) atHub.delete(c.k);
      // The record of a case that is out goes along to a new recomposition run. It is out all the while.
      const closing = c.stage === 'excluded' ? c.excluded ?? '' : c.after_record?.waits;
      // One that comes back begins its rounds anew, and its runs without a conclusion.
      if (closing !== undefined) away.add(c.k); else if (away.delete(c.k)) for (const plan of [...noVerdict.keys()]) if (plan.split(' ')[1] === c.k) noVerdict.delete(plan);
      const why = leftForConflict(closing) || leftAsUnsupported(closing) ? closing : undefined, stood = standing.get(c.k) ?? [];
      if (why === undefined) { if (waitsFor.delete(c.k) && closing === undefined) met.add('a case comes back by a decision or a new version'); }
      else if (waitsFor.get(c.k) !== why) {
        waitsFor.set(c.k, why);
        // A closing that an older version left behind is judged by the renewal, not here.
        const used = (c.device_rounds ?? 0) + (c.audit_rounds ?? 0) + (c.unwritten_rounds ?? 0);
        // The manual is a reference (decision 254): a conflict with it waits when no round is left. A renewal begins the count anew.
        if (why === CLOSING.author_conflict && askedOf(c.k) === 'conflict' && used && used < MAX_ROUNDS) wrong.push(`${c.k} left for a conflict with the manual after ${used} rounds`);
        if (leftForConflict(why) ? stood.length : stood.some((words) => !c.told?.includes(words))) wrong.push(`${c.k} left for “${why}”, and the user had decided on it: ${stood.join('; ')}`);
      }
      if (stood.length && closing === undefined) met.add('a case with a decision goes on');
      if (c.hub_refused && planIn.has(c.autoid)) judgedWrong.add(planIn.get(c.autoid)!);
      const rounds = (c.device_rounds ?? 0) + (c.audit_rounds ?? 0) + (c.unwritten_rounds ?? 0);
      if (rounds > MAX_ROUNDS) wrong.push(`${c.k} has used ${rounds} rounds`);
      const ruled = closing === CLOSING.ruled_defect;
      if (ruled && !out.has(c.k)) { out.add(c.k); met.add('a case leaves for a ruling'); if (lineFor(c.k)) without.delete(c.k); if (last.get(c.k) !== 'fail') wrong.push(`${c.k} left for a ruling, and its last run says ${last.get(c.k) ?? 'nothing: it has not run'}`); }
      // One that is back in the workbook it had passed in is delivered with that pass, and what was ruled of its failure in the run of all cases is kept with that run.
      if (!ruled && out.delete(c.k)) { if (closing === undefined) met.add('a case goes on when its line is gone'); if (!without.has(c.k) && !(kept().whole?.result && kept().whole!.ruled?.[c.k]?.length)) wrong.push(`${c.k} was out for a ruling whose line stood all the time, and it is ${c.stage}`); }
    }
    standing = new Map(all.map((k) => [k, decisionsOn(k)]));
  }

  // The Hub and the devices. The Hub judges a plan alike each time, and one whose refusal the state holds is not handed in again under the same version of the pack: a refusal that comes while others are still written is
  // dealt with when its batch has its turn. The same plan runs three times at most without a conclusion.
  const judgedWrong = new Set<string>(), noVerdict = new Map<string, number>(), asksOfRun = new Map<string, number>(), lostNow = new Set<string>(), readBefore = new Set<string>(), planIn = new Map<string, string>();
  const planOf = (k: string, plan: string): string => `${version}.${kept().renewed ?? 0} ${k} ${writerOf(plan)}`;
  /** What the last run of each plan said of it, by the case and its writer. */
  const saidOf = new Map<string, string>();
  // In some compiles the devices refuse one command or more each time. The cases that came back with each of them, and how often a case was sent back for it while its plan waited.
  const refuses = of([0, 0, 0.5, 0.9], 'refuses a command'), COMMANDS = ['one', 'two', 'three'], cameWith = new Map(COMMANDS.map((one) => [one, new Set<string>()])), wentFor = new Map<string, number>(), toldOf = new Map<string, number>(), reads = new Map<string, Set<string>>();
  const refusedOf = (k: string, writer: number): string[] => (writer < 5 ? COMMANDS.filter((one) => drawn('sends', k, writer, one) < 0.5 && drawn('refuses', one) < refuses) : []);
  /** Those of them that the pack says of a plan: two other cases have come back with the command. */
  const refusedSo = (k: string, one: string): boolean => [...cameWith.get(one)!].filter((other) => other !== k).length > 1;
  const saidBefore = (k: string, plan: string): string[] => refusedOf(k, writerOf(plan)).filter((one) => refusedSo(k, one));

  // The runs of all cases in one workbook: in some compiles cases fail there that pass alone, with every plan of theirs or by chance, in some the executor ends such a run at its limit, and in some the Hub gives no judgement of a hand-in.
  const wholes = new Set<string>(), begun = new Map<string, { from: number; run: string }>(), casesOf = new Map<string, readonly string[]>(), plansOf = new Map<string, Record<string, string>>(), together = of([0, 0.15, 0.4, 0.8], 'fails together'), byChance = of([0, 0.1], 'by chance'), cutShort = of([0, 0, 0.25], 'cut short'), blind = of([0, 0, 0.08], 'blind');
  let handed: Record<string, string> = {};
  // In some compiles a booking runs out at any moment, and a launch that comes after that may be given another one. In some a launch ends while records are with the Hub, whose answer may lie in the folder then.
  const runsOut = of([0, 0, 0.01, 0.04], 'bookings run out'), over = new Set<string>(), cutAtHub = of([0, 0, 0.4], 'cut at the Hub'), atHub = new Set<string>();
  let booking = BOOKING, bookings = 1;
  // In some the rules of the executor are registered anew, between two launches or when a workbook is handed in: with the numbers of another release, and now and then with a fact more. The Hub may send no workbook that is bound to those before.
  const registers = of([0, 0, 0.1, 0.3], 'rules registered anew'), facts: string[] = [];
  let release = 1, factsAtStart = 0;
  const rules = () => ({ schema: 'runtime-contract@2', runtime: { runner_sha256: sha256(`release ${release}`), block_model: { facts: [...facts] } } });
  function newRelease(...at: unknown[]): void {
    if (launch > 6 || drawn('registers', ...at) >= registers) return;
    release++; met.add('the rules of the executor are registered anew');
    if (drawn('a fact', release) < 0.4) facts.push(`Fact ${release}.`);
  }
  // In some the launch before had handed a subagent's work in, and was stopped before it had the answer.
  const lostAnswers = of([0, 0, 0.1, 0.4], 'answers lost');
  let steps = 0;
  const w = await makeWorld({
    twice: ([command]) => { if (command !== 'next' || drawn('answer lost', ++steps) >= lostAnswers) return false; met.add('a step is handed in twice'); return true; },
    cases: n, batchSize: int(1, 3, 'batch'), meanwhile: true, over, documents: () => ({ contract: rules(), profile: { schema: 'runtime-profile@1' } }),
    // What a renewal took along goes on in several commands: a hand-in takes the time of one.
    takes: (tool) => (tool === 'open-compile.ts' ? 30_000 : tool === 'submit-records.ts' ? 25_000 : tool === 'check-plan.ts' ? 5_000 : 0),
    // Most often one workbook holds all cases; else it takes two, one would run too long, or no two fit into one.
    whole: (batches, asked) => {
      const how = drawn('room', asked, batches.length), one = (seconds: number | null) => ({ workbooks: [{ batches, seconds }], apart: {} });
      if (how < 0.15 && batches.length > 2) { const at = 1 + Math.floor(drawn('cut at', asked) * (batches.length - 1)); return { workbooks: [{ batches: batches.slice(0, at), seconds: 1200 }, { batches: batches.slice(at), seconds: of([1200, 1200, 4914], 'seconds', asked) }], apart: { rows: true } }; }
      return how < 0.25 ? one(4914) : how < 0.3 ? { workbooks: batches.map((alone) => ({ batches: [alone], seconds: 60 })), apart: { rows: true } } : one(how < 0.4 ? null : 1200);
    },
    cutAfter: (_run, merge) => (wholes.has(merge) && drawn('cut short', merge) < cutShort ? (met.add('the executor ends a run of all cases'), Math.floor(drawn('after', merge) * casesOf.get(merge)!.length)) : undefined),
    unjudged: ({ cases, stage }) => (launch < 9 && drawn('blind', cases.join(), stage, version) < blind ? cases : undefined), pack: () => `x@${version}`, quoted: { author: AUTHOR, root: ROOT, entries: [entryOf(NOT_SUPPORTED), entryOf(RANGE)], specification: SPECIFIED },
    // From the fifth writer of a case on every plan holds, so that each compile comes to its end.
    verdict: (_run, autoid, plan, merge) => { const k = caseOf(autoid), writer = writerOf(plan); if (wholes.has(merge) && (writer < 5 && drawn('fails together', k, writer) < together || drawn('by chance', merge, k) < byChance)) return 'fail'; return writer < 5 && drawn('no conclusion', merge, k) < silentRuns ? 'none' : refusedOf(k, writer).length || writer < 5 && drawn('fails', k, writer) < (every ? 1 : askedOf(k) ? 0.85 : fails) ? 'fail' : 'pass'; },
    refuse: (_n, { cases, stage, plans }) => {
      const found = cases.filter((autoid) => {
        const k = caseOf(autoid), plan = plans[autoid]!, writer = writerOf(plan), id = planOf(k, plan);
        planIn.set(autoid, id); if (stage === 'merge') handed = plans;
        if (judgedWrong.has(id)) wrong.push(`${k} is handed in again with the plan that the Hub had judged wrong (${id})`);
        return writer < 5 && drawn('refused', k, writer) < refused && of(['plan', 'merge'] as const, 'refused at', k, writer) === stage;
      });
      if (!found.length) return undefined;
      met.add('the Hub judges a plan wrong');
      return { kind: stage, cases: found.map((autoid) => ({ item: 'doc:' + caseOf(autoid).padStart(2, '0'), requirement: 'x', words: `合成：第 ${1 + writerOf(plans[autoid]!)} 行不对` })) };
    },
    // An administrator settles such a run between two launches, or the Hub finds out by itself. Until then nobody knows whether it was on the devices, and its plans are not handed in again.
    lost: (run) => {
      if (drawn('lost', run) >= lost) return undefined;
      const asked = (asksOfRun.get(run) ?? 0) + 1, found = drawn('found out', run) < 0.4; asksOfRun.set(run, asked);
      if (asked <= int(1, 2, 'lost for ' + run)) { met.add('the Hub loses sight of a run'); lostNow.add(run); return 'unknown'; }
      lostNow.delete(run); if (!found) met.add('an administrator settles a run');
      return found ? undefined : 'settled';
    },
    submitPlans: ({ run }) => { if (lostNow.has(run)) wrong.push(`the plans of ${run} are handed in again, and nobody knows what came of it`); return undefined; },
    unsent: (asked) => {
      const bound = readJson(join(kept().plan_dir!, 'sources', 'contract.json'));
      if (JSON.stringify(bound) !== JSON.stringify(rules()) && drawn('not sent', asked) < 0.6) { met.add('a workbook that is bound to earlier rules is not sent'); return { fact: '合成：执行器报告的规则身份与绑定文档不一致', next_action: '合成' }; }
      if (drawn('turned down', asked) >= turnedDown) return undefined; met.add('a workbook is turned down'); return { outcome: of(['target_rejected', 'proven_not_executed'] as const, 'how', asked) };
    },
    says: (autoid) => (askedOf(caseOf(autoid)) === 'refused' ? REFUSED : undefined),
    handedIn: (cases, run) => { newRelease('hand-in', run); look(); plansOf.set(run, handed); casesOf.set(run, [...cases]); if (kept().whole && kept().whole!.result === undefined) wholes.add(run); for (const c of kept().cases ?? []) if (cases.includes(c.autoid) && c.stage !== 'ready') wrong.push(`${c.k} is ${c.stage}${c.excluded ? ` (${c.excluded})` : ''} and goes to the devices`);
      // It goes there with the plan that it has now, and has been told of what the devices refused each time in the others that are back, unless nobody writes for it.
      for (const c of kept().cases ?? []) if (cases.includes(c.autoid) && c.stage === 'ready') {
        const plan = handed[c.autoid]!, now = readFileSync(join('cases', c.k, 'ready', c.plan.index + '.json'), 'utf8'), untold = c.again || kept().volume ? [] : saidBefore(c.k, plan).filter((one) => !reads.get(c.k)?.has(one));
        if (writerOf(plan) !== writerOf(now)) wrong.push(`${c.k} goes to the devices with the plan of writer ${writerOf(plan)}, and has that of writer ${writerOf(now)}`);
        if (untold.length) wrong.push(`${c.k} goes to the devices with ${untold.join(', ')}, and nobody was told that these were refused each time`);
      }
      // Where the devices have run all cases together and that was given up, it is not begun anew with the same cases and plans.
      const series = kept().whole;
      if (series?.n === 1 && series.result === undefined) {
        const same = JSON.stringify([version, kept().renewed, kept().cases!.flatMap((c) => (c.stage === 'ready' ? [[c.k, c.ready_sha256]] : []))]), earlier = begun.get(same);
        if (earlier && earlier.from !== series.from && readBefore.has(earlier.run)) wrong.push(`all cases run together again with the plans of ${earlier.run}, which was given up`);
        begun.set(same, { from: series.from, run });
      }
      // Until a run of all cases was given up, a case that has passed goes to the devices with all of them only. That of a compile of one batch is a run for the delivery (volume), and the Hub may give no judgement of it: then its parts run. A case
      // that was set aside because nobody answered for it, or the Hub gave no judgement of it, is taken up in a workbook of its own.
      const before = kept(), books = new Set(before.cases?.filter((c) => c.stage === 'ready').map((c) => c.part ?? c.batch ?? 1));
      if (books.size > 1 && !before.whole && !before.volume && cases.every((autoid) => !unanswered.has(caseOf(autoid)) && saidOf.get(`${caseOf(autoid)} ${writerOf(handed[autoid]!)}`) === 'pass')) wrong.push(`${cases.map(caseOf).join(', ')} have passed, and run once more before the run of all cases`);
    },
    ran: (rows, run) => {
      // Read again after a cut it is no other run.
      const again = readBefore.has(run); readBefore.add(run);
      for (const row of rows) {
        const k = caseOf(row.item), plan = planIn.get(row.item)!;
        if (row.verdict !== 'none') for (const one of refusedOf(k, Number(plan.split(' ')[2]))) cameWith.get(one)!.add(k);
        last.set(k, row.verdict); unanswered.delete(k); runsOf.set(k, [...(runsOf.get(k) ?? []), { run, verdict: row.verdict }]); saidOf.set(plan.slice(plan.indexOf(' ') + 1), row.verdict);
        if (row.verdict !== 'none' || kept().volume) { noVerdict.delete(plan); continue; }
        if (again) continue;
        const times = (noVerdict.get(plan) ?? 0) + 1; noVerdict.set(plan, times); met.add('a run without a conclusion');
        if (times > 3) wrong.push(`${k} runs a ${times}th time with one plan of which no run came to a conclusion`);
      }
    },
    ends: async (label, start) => {
      const mine = launch, [kind, k] = label.split(' ') as [string, string];
      if (kind === '重组' && atHub.has(k)) wrong.push(`${k} goes to a recomposer, and its finished record was with the Hub when a launch ended`);
      user(kind, often / 2); await wait(drawn('slow', label, start) < 0.2 ? 15 : 1);
      if (mine !== launch || power.off || launch < 3 && drawn('silent', label, start, launch) < silent) return false;
      // What an auditor finds is by the plan alone: the same plan is judged alike.
      const at = join('cases', k, 'audit'), brief = kind === '审计' ? readdirSync(at).find((name) => name.endsWith('.brief.json') && !existsSync(join(at, name.replace('.brief.', '.verdict.')))) : undefined;
      if (brief) { const writer = writerOf(readFileSync(join('cases', k, 'plan', brief.split('.')[0]! + '.json'), 'utf8')); writeFileSync(join(at, brief.replace('.brief.', '.verdict.')), JSON.stringify({ back: writer < 5 && drawn('sent back', k, writer) < sentBack })); }
      return true;
    },
    // Now and then a writer says that it has written the plan, and the file is as it was. One that gets a finished plan for what came back may well leave it so.
    writes: (label, start) => !(start > 1 && start < 5 && drawn('left as it was', label, start) < (kept().cases?.some((c) => c.k === label.split(' ')[1] && c.finished) ? 0.4 : leaves)), writerResult: () => ({ outcome: 'written', reason: '' }),
    attributor: ({ autoid, prompt, run }) => {
      const k = caseOf(autoid), asked = askedOf(k), { statement, reference } = asked === 'a specification' ? { statement: SPECIFIED, reference: specificationOf(SPECIFIED) } : entryOf(asked === 'conflict' ? RANGE : NOT_SUPPORTED);
      user('analysis', often / 2);
      return { judged: '合成', cause: '合成', remedy: '合成', ...(asked === 'refused' ? { evidence: REFUSED } : {}), attribution: asked ? causeOf(k) : / stood in one workbook in this run/.test(prompt) && drawn('passes', k, run) < 0.4 ? 'transient' : 'producer_error', ...(asked ? { author_conflict: { author: AUTHOR, manual: statement, reference } } : {}) };
    },
    gate: (tool, args) => {
      const done = (value: object) => ({ code: 0, stdout: JSON.stringify(value), stderr: '' });
      if (tool === 'task-brief.ts' && flagOf(args, '--role') === 'write') {
        const k = caseOf(flagOf(args, '--case')), returns = args.includes('--prior-returns') ? flagOf(args, '--prior-returns').split(',') : [], file = flagOf(args, '--out'), verdict = existsSync(file) ? saidOf.get(`${k} ${writerOf(readFileSync(file, 'utf8'))}`) : undefined;
        const held = args.includes('--held') ? flagOf(args, '--held') : undefined, is = verdict === undefined ? 'new' : verdict === 'pass' ? 'passed' : verdict === 'none' ? 'silent' : 'ran';
        if (new Set(returns).size !== returns.length) wrong.push(`the writer of ${k} is given one run as two rounds: ${returns.join(', ')}`);
        // Settled: it ran, and does not run again as it is.
        if (held !== undefined && (held === 'settled' ? 'ran' : held) !== is) wrong.push(`the writer of ${k} is told that the plan it has is ${held}, and by its runs it is ${is}`);
        if (held !== undefined) met.add(`a writer has a plan that is ${held}`);
        const told = readJson(join(flagOf(args, '--run'), 'sources', 'contract.json')).runtime.block_model.facts.length;
        // What a writer of the case has read: his task, and what the check of his own says of whatever he sends, as things stand when he is sent. The state may not hold for told what none of them could read.
        const read = reads.get(k) ?? new Set<string>(), note = args.includes('--note') ? flagOf(args, '--note') : ''; reads.set(k, read);
        for (const one of COMMANDS) if (refusedSo(k, one) || note.includes(`The plan sends ${one}.`)) read.add(one);
        if (told < factsAtStart) wrong.push(`the writer of ${k} is sent with ${told} of the ${factsAtStart} facts that the rules of the executor had when launch ${launch} began`);
      }
      if (tool === 'fidelity-brief.ts') { const plans = flagOf(args, '--plans'); for (const name of readdirSync(plans)) if (name.endsWith('.json') && !readJson(join(plans, name))?.fidelity) writeFileSync(join(flagOf(args, '--out'), name.replace('.json', '.12345678.brief.json')), '{}'); return done({ ok: true }); }
      if (tool === 'fidelity-apply.ts') {
        const plans = flagOf(args, '--plans'), briefs = flagOf(args, '--briefs'), verdict = readdirSync(briefs).find((name) => name.endsWith('.verdict.json')), name = verdict?.replace(/\..*$/, '.json');
        if (name === undefined) return done({ ok: true });
        if (readJson(join(briefs, verdict!)).back) return done({ ready: false, attention: [{ file: name, state: '未确认', message: '合成', english: 'synthetic finding' }], rows: [{ n: 'a1', verdict: 'changed', step_indices: [1], rationale: '合成' }] });
        // As functions/fidelity-apply.ts writes it: the judgment stands in the plan as it is sent, which is no draft any more.
        const { schema: _draft, ...sent } = readJson(join(plans, name));
        writeFileSync(join(plans, name), JSON.stringify({ ...sent, fidelity: { by: `x@${version}` } }));
        return done({ ok: true });
      }
      if (tool === 'submit-records.ts' && !power.off && launch < 5 && drawn('cut at the Hub', launch, counted.get('hand-in') ?? 0) < cutAtHub) {
        const dir = flagOf(args, '--records'), names = readdirSync(dir).filter((name) => /^\d+\.json$/.test(name)).map((name) => name.slice(0, -5));
        counted.set('hand-in', (counted.get('hand-in') ?? 0) + 1);
        for (const c of readJson('pipeline.json').cases) if (c.hand_in?.directory === dir) { atHub.add(c.k); if (c.stage !== 'recomposing' || c.stopped !== undefined) wrong.push(`${c.k} is ${c.stage} (${c.stopped}) while its record is with the Hub`); }
        if (drawn('answer', launch) < 0.4) writeFileSync(join(dir, `answer-${launch}-1.txt`), '合成答复\n供模型引用\n' + JSON.stringify({ call_result: 'ok', acceptance: 'accepted', result: { partitions: { accepted: names.map((name) => ({ item: 'n/r' + name, requirements: [{ requirement: 'record', status: 'satisfied', claims: [] }] })) } } }));
        met.add('a launch ends while records are with the Hub'); power.off = true;
        return { code: 1, stdout: '', stderr: '' };
      }
      // What the pack says of a plan that sends what the devices refused each time, to its writer and in the look at the finished plans that wait.
      if (tool === 'refused-in-plans.ts') return done((JSON.parse(flagOf(args, '--plans')) as Array<{ file: string; own: string }>).map(({ file, own }) => ({ own, facts: saidBefore(caseOf(own), readFileSync(file, 'utf8')).map((place) => ({ place, each: true, at: [place], heads: [`The plan sends ${place}`], said: 'It was refused each time.', lines: [] })) })));
      if (tool === 'check-plan.ts') { const file = flagOf(args, '--file'), places = saidBefore(/cases[\\/](\d+)/.exec(file)![1]!, readFileSync(file, 'utf8')); return places.length ? done({ ok: true, refused_before: places.map((place) => `The plan sends ${place}. It was refused each time.`), refused_places: places }) : undefined; }
      if (tool !== 'carry-plans.ts') return undefined;
      // A carried plan is the plan it was.
      const from = flagOf(args, '--source-plans'), into = flagOf(args, '--plans'), again = (args.includes('--rework') ? flagOf(args, '--rework') : args.includes('--exclude') ? flagOf(args, '--exclude') : '').split(',');
      mkdirSync(into, { recursive: true });
      const carried = readdirSync(from).filter((name) => name.endsWith('.json') && !again.includes(autoidOf(Number(name.slice(0, -5))))).map((name) => { const text = readFileSync(join(from, name), 'utf8'), file = join(into, name); writeFileSync(file, text); return { autoid: autoidOf(Number(name.slice(0, -5))), file, sha256: sha256(text) }; });
      return done({ schema: 'carry-plans@1', carried, needs_recheck: [], skipped: { rework: again } });
    },
    intercept: (tool, words) => {
      // What is drawn goes by the number of the command, and this one does nothing here: the numbers keep the compiles that they stand for.
      if (tool === 'update-environment.ts') return undefined;
      look();
      const step = tool === 'pipeline.ts' ? words[0]! : tool;
      if (['download-returns.ts', 'assemble-delivery.ts', 'rework', 'reopen', 'renew'].includes(step)) user(step);
      if (!over.has(booking) && drawn('runs out', launch, counted.get('commands') ?? 0) < runsOut) { over.add(booking); met.add('a booking runs out'); }
      counted.set('commands', (counted.get('commands') ?? 0) + 1);
      if (step === 'rebook') met.add('a round goes on under a new booking');
      if (step === 'resume' && words.includes('--meanwhile')) met.add('what a renewal took along goes on beside the subagents');
      return undefined;
    },
    inputs: () => ({ changed: readJson(join(kept().plan_dir ?? 'plan-run', 'run.json'))?.pack === `x@${version}` ? [] : ['pack', ...(manuals(version) ? ['knowledge'] : [])] }),
  });
  globalThis.fetch = async (url) => { const body = w.exported(new URL(String(url)).pathname); return new Response(body ?? '{}', { status: body === undefined ? 404 : 200, headers: body === undefined ? {} : { 'content-digest': `sha-256=:${createHash('sha256').update(body).digest('base64')}:` } }); };

  /** What a delivery holds of the cases, against what the state says of them. */
  async function delivered(): Promise<void> {
    const words = w.delivered.at(-1)!.words, state = kept(), ran = flagOf(words, '--runs').split(',').flatMap((run) => { const jobs = parseRunJobs(JSON.parse(w.exported(`/run-export/${run}/jobs`)!), run); return neverReachedBed(run, jobs) ? [] : [settledDispatch(run, jobs)]; });
    // What failed in a whole run that was given up is not held against the workbooks that had passed before it.
    const dispatches = ran.filter((d) => !state.whole_aside?.includes(d.run)), whole = state.whole;
    const assembly = assemble(all.map((k) => autoidOf(Number(k))), dispatches, { combineDisjointPasses: dispatches.length > 1 }), accepted = assembly.cases.filter((one) => one.status === 'accepted').map((one) => one.autoid), others = assembly.cases.filter((one) => one.status !== 'accepted').map((one) => one.autoid);
    const made = await finalNotes({ state: 'pipeline.json', ...(words.includes('--returns') ? { returns: flagOf(words, '--returns') } : {}), add: others, drop: accepted }), parts = [...accepted, ...made.undelivered.map((row) => row.autoid)];
    if (parts.length !== n || new Set(parts).size !== n || assembly.totals.accepted !== accepted.length || assembly.totals.cases !== n) wrong.push(`launch ${launch} delivers ${accepted.length} cases and accounts for ${made.undelivered.length} others, of ${n}`);
    const books = assembly.passRuns ?? (assembly.pass ? [assembly.pass] : []), caseAt = (autoid: string): Case => state.cases!.find((one) => one.autoid === autoid)!;
    if (whole?.n) met.add(whole.result === undefined ? 'all cases pass in one workbook' : 'the run of all cases is given up');
    if (whole && whole.n > MAX_WHOLE_RUNS) wrong.push(`launch ${launch} delivers after ${whole.n} runs of all cases`);
    if (books.length > 1 && (!whole || whole.result === undefined && !whole.split && !whole.why)) wrong.push(`launch ${launch} delivers ${books.length} workbooks, and nothing says why`);
    if (new Set(books.flatMap((book) => book.items)).size !== books.flatMap((book) => book.items).length) wrong.push(`launch ${launch}: a case stands in two workbooks`);
    // Each delivered case passed in the workbook it is delivered in, with the plan that the compile holds.
    for (const book of books) for (const autoid of book.items) {
      const c = caseAt(autoid), file = join('cases', c.k, 'ready', c.plan.index + '.json'), now = existsSync(file) ? writerOf(readFileSync(file, 'utf8')) : 0, then = writerOf(plansOf.get(book.run)?.[autoid] ?? '');
      if (book.rows.find((row) => row.item === autoid)?.verdict !== 'pass') wrong.push(`launch ${launch}: ${c.k} is delivered from a run in which it did not pass`);
      if (c.stage !== 'ready' || now !== then) wrong.push(`launch ${launch}: ${c.k} is ${c.stage} with the plan of writer ${now} and is delivered with that of writer ${then}`);
    }
    // What had passed before the run of all cases is not lost by it: where that is given up each such case is delivered, unless it did not pass when its batch ran as a whole after that, or waits for the Hub to judge that batch, and else a run of its workbook passed, with the cases
    // that are left of it. A batch that ran by itself beside the others can have lost its last case like that.
    const failedSince = (k: string): boolean => { const all = runsOf.get(k) ?? []; return all.slice(all.findLastIndex(({ run }) => wholes.has(run)) + 1).some(({ verdict }) => verdict !== 'pass'); };
    for (const c of state.cases!) if (whole?.apart[c.k] !== undefined && !accepted.includes(c.autoid) && (whole.result !== undefined ? !failedSince(c.k) && !WAITS.has(c.stop_kind as StopKind) : !(whole.apart[c.k]!.alone && last.get(c.k) !== 'pass') && !books.some((book) => wholes.has(book.run) && book.items.some((autoid) => whole.apart[caseAt(autoid).k]?.part === whole.apart[c.k]!.part)))) wrong.push(`launch ${launch}: ${c.k} had passed before the run of all cases (${whole.result}), and is not delivered: ${c.stage} ${c.excluded ?? ''}`);
    for (const c of state.cases!) {
      const ruling = made.rulings[c.autoid], ruled = c.stage === 'excluded' && c.excluded === CLOSING.ruled_defect && lineFor(c.k);
      if (c.stage === 'ready' && state.volume?.result !== 'failed' && !accepted.includes(c.autoid)) wrong.push(`${c.k} is ready and not delivered`);
      if (c.stage !== 'ready' && !c.excluded) wrong.push(`${c.k} is ${c.stage}, and nothing says why it is not delivered`);
      if (ruled !== (ruling !== undefined) || ruled && ruling!.words.join() !== c.defect_ruled!.join()) wrong.push(`${c.k} is ${c.stage} (${c.excluded}), and the report has the ruling ${JSON.stringify(ruling)}`);
      const rounds = (c.device_rounds ?? 0) + (c.audit_rounds ?? 0) + (c.unwritten_rounds ?? 0), tries = /^同一份自动化用例 (\d+) 次/.exec(c.excluded ?? '')?.[1];
      if (c.stage === 'excluded' && c.stop_kind === 'hub_refused' && rounds < MAX_ROUNDS) wrong.push(`${c.k} is out for a plan the Hub judged wrong, and has used ${rounds} rounds`);
      if (tries !== undefined && tries !== '3' || c.excluded?.startsWith('测试执行第')) wrong.push(`${c.k} is out for “${c.excluded}”`);
      // A decision that stood when the launch began: a case it is on waits for no decision, and is not out without having been worked on with it, unless nothing can be opened for it any more.
      // Nor where the user has ruled its failure a defect of the device. A ruling taken back while a launch runs is out of force for the next one: the last step that reads scope.md may be behind it.
      const ends = ruled || c.excluded === CLOSING.ruled_defect && tookBack.get(c.k) === launch, decided = c.stage !== 'excluded' || ends || WAITS.has(c.stop_kind as StopKind) || state.volume?.result === 'failed' || over.has(booking) ? [] : decidedAtStart.get(c.k) ?? [];
      if (decided.length) met.add('a case is out although the user has decided on it');
      if (decided.length && (leftForConflict(c.excluded) || decided.some((words) => !c.told?.includes(words)))) wrong.push(`${c.k} is out for “${c.excluded}”, and nobody was sent for it with what the user had decided before the launch began: ${decided.join('; ')}`);
      // A line that stood when the launch began: only where a step that opens a run, or the end of the compile, came after it can it have been read. It is about no run that was set aside with a run of all cases.
      if (c.stage === 'excluded' && stoodAtStart.has(c.k) && runsOf.get(c.k)?.findLast(({ run }) => !state.whole_aside?.includes(run))?.verdict === 'fail' && !ruling) wrong.push(`${c.k} is out for “${c.excluded}”, and the report does not have the ruling that stood since the launch began`);
    }
  }

  const folder = process.cwd();
  let ended = '';
  for (let more = int(0, 2, 'launches after the end'); launch < LAUNCHES;) {
    if (launch) { user('between', 0.5); newRelease('between', launch); }
    launch++; stoodAtStart.clear(); decidedAtStart.clear(); for (const { k, plain } of card) if (plain) decidedAtStart.set(k, decisionsOn(k)); else stoodAtStart.add(k);
    if (over.has(booking) && drawn('books again', launch) < 0.8) booking = 'run_01bookingbookingbooki' + String(++bookings).padStart(2, '0');
    const held = !over.has(booking);
    factsAtStart = held ? facts.length : 0;
    cutAt(cuts[launch - 1] ?? 0);
    const said: Record<string, unknown> = await w.run(startArgs({ booking })).catch((error: Error) => ({ status: 'threw', reason: String(error.stack) }));
    const cut = power.off;
    power.off = false;
    let answered = false;
    if (cut) { met.add('a launch is cut'); await wait(30); }
    else if (said.status === 'done') {
      look(); ended = 'done';
      if (said.delivery !== null) await delivered();
      // Nobody is asked, also where every case is out for a conflict. Sooner or later the user decides on them all the same.
      if (String(said.reply).includes('您决定')) wrong.push(`launch ${launch} asks the user to decide: ${String(said.reply)}`);
      const cases = kept().cases ?? [], open = cases.length && cases.every((c) => leftForConflict(c.stage === 'excluded' ? c.excluded : undefined)) ? cases.filter((c) => !decidedAtStart.get(c.k)?.length) : [];
      if (open.length) {
        met.add('every case is out for a conflict');
        if (drawn('answers', launch) < 0.5) { answered = true; for (const { k } of open) card.push({ k, words: `合成答复 ${launch}`, plain: true }); writeCard(); met.add('the user decides on cases that are out'); }
      }
    } else {
      look(); ended = `${said.status}: ${String(said.reason)}`;
      // For want of a booking a launch stops where it was given one that is over, or its own ran out meanwhile.
      const unbooked = said.kind === 'booking_over' || String(said.reason).includes('这次预订没有占着测试环境');
      if (unbooked ? !over.has(booking) : !CAN_STOP.has(said.kind)) wrong.push(`launch ${launch} ${held ? '' : '(its booking is over) '}${ended} ${String(said.detail)}`);
    }
    const goneOn = version <= renewals && launch > version && kept().cases !== undefined;
    if (goneOn) {
      // An older version had other words for these closings, and left to a ruling what is not supported.
      const state = readJson('pipeline.json');
      if (older && version === 1) for (const c of state.cases as Case[]) if (c.stage === 'excluded' && (c.excluded === CLOSING.unsupported || leftForConflict(c.excluded))) { c.excluded = of([CLOSING.author_conflict, ...CONFLICT_CLOSINGS_BEFORE, ...(c.excluded === CLOSING.unsupported ? [UNSUPPORTED_CLOSING_BEFORE] : [])], 'older', c.k); met.add('a closing of an older version'); }
      writeFileSync('pipeline.json', JSON.stringify(state));
      version++; if (manuals(version)) atHub.clear(); met.add(manuals(version) ? 'the manuals are published anew' : 'the pack is published anew');
    } else if (!cut && ended === 'done' && !answered && more-- <= 0) break;
  }
  for (const c of kept().cases ?? []) {
    if (c.stage === 'excluded' && c.excluded === CLOSING.ruled_defect && !lineFor(c.k) && kept().volume?.result !== 'failed') { if (launch < LAUNCHES) continue; wrong.push(`${c.k} is still out for a ruling whose line is gone`); }
    if (c.stage === 'excluded' && leftForConflict(c.excluded) && askedOf(c.k) === 'refused' && version > 1) wrong.push(`${c.k} waits for a ruling, and the manual and the device both say that it is not supported`);
    if (c.excluded) met.add(`out: ${c.excluded}`);
  }
  for (const [part, what] of [['有了新版本：', 'a compile goes on under newer rules'], ['只换了编号', 'a release that says nothing new']] as const) if (w.logs.some((line) => line.includes(part))) met.add(what);
  if (ended !== 'done') wrong.push(`after ${launch} launches: ${ended}`);
  if ((kept().cases ?? []).length !== n) wrong.push(`${(kept().cases ?? []).length} of ${n} cases are left in the state`);
  process.chdir('/'); rmSync(folder, { recursive: true, force: true });
  return { wrong, met };
}

// The last ones meet what the first seldom do: a compile in which every case waits, a user who answers, a plan whose runs came to no conclusion, and what becomes of a finished plan that goes to a writer for what came back. In 105 and 128 a batch once
// went to the devices with such a plan: its position was read while the plan was on its way back to a writer.
const numbers = (process.env.RANDOM_COMPILES ?? '1-24 45 57 76 97 105 106 113 119 124 128 194 223 318 3019').split(' ').flatMap((range) => { const [from, to = from] = range.split('-').map(Number) as [number, number?]; return Array.from({ length: to! - from + 1 }, (_, n) => from + n); });
test('whatever the user writes in scope.md of the failure of a case, and whenever, a compile ends with every case delivered or left out for a reason, and no case that is out goes to the devices', { timeout: 60_000 * Math.max(5, numbers.length / 10) }, async () => {
  const wrong: string[] = [], met = new Set<string>();
  for (const seed of numbers) {
    const one = await compile(seed);
    for (const what of one.met) met.add(what);
    wrong.push(...one.wrong.map((what) => `${seed}: ${what}`));
  }
  assert.deepEqual(wrong, []);
  // Of numbers that someone asks for nothing is asked but that nothing is wrong.
  if (process.env.RANDOM_COMPILES === undefined) for (const what of ['a step is handed in twice', 'a case leaves for a ruling', 'a case goes on when its line is gone', 'a line for a case that passed', 'a line for a case that has not run', 'a line for a case that is not there', 'a line for a case that has one', 'a closing of an older version', `out: ${CLOSING.unsupported}`, 'the Hub judges a plan wrong', 'a run without a conclusion', 'the Hub loses sight of a run', 'all cases pass in one workbook', 'the run of all cases is given up', 'an administrator settles a run', 'a workbook is turned down', 'a case comes back by a decision or a new version', 'a case with a decision goes on', 'every case is out for a conflict', 'the user decides on cases that are out', 'a writer has a plan that is silent', 'a case is out although the user has decided on it', 'the pack is published anew', 'the manuals are published anew', 'what a renewal took along goes on beside the subagents', 'a booking runs out', 'a round goes on under a new booking', 'a launch ends while records are with the Hub', 'the rules of the executor are registered anew', 'a compile goes on under newer rules', 'a release that says nothing new', 'a workbook that is bound to earlier rules is not sent', 'a finished plan goes to a writer first for what came back', 'such a plan: its writer hands it in as it was', 'such a plan: no writer leaves another, and it runs as it was']) assert.ok(met.has(what), `none of these compiles met this: ${what}; ${[...met].join(', ')}`);
});
