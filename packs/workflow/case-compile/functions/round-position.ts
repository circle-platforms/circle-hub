// Where a compile stands, read from the files it keeps and from nothing else: the open record, the two downloaded runs, the pipeline
// state, and what has been produced for the plan run the state points at (the collected plans, the merge attempts, the device returns
// and the failure notes), all of which live in the directory of that plan run. A script that drives the compile asks this after every
// step and acts on the answer, so a rerun after an interruption continues where the files say it stopped.
import REQUIREMENTS from '../requirements.json' with { type: 'json' };
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CLOSING, countsSaid, defectWritten, leftUnsolved, MAX_ROUNDS, MAX_VOLUMES, culprits, failed as failedRow, leftAsDefect, leftAsUnsupported, leftForConflict, listLines, defectRunsSaid, ranJob, reachedNoDevice, readNotes, rootCause, isUnproven, unjudged, unpassedRow, type CaseOutcome, type Notes, type RootCause, type Unpassed } from './delivery.ts';
import { HOST_READS_DIRECTORY, readFileName, READS_DIRECTORY } from './device-read-lines.ts';
import { externalNamed, resultOfBound, SEARCH_DIRECTORY, SEARCH_FILE, type SearchResult } from './specification-search.ts';
import { leftOut, WAITS, type LeftOut, type NotAgain, type StopKind } from './stop-words.ts';
import { ATTRIBUTION_CAUSE, CLOSED_CAUSE, readableSentence } from './root-cause.ts';
import { deviceDefectRulings, extractScopeUserRulings } from './scope.ts';
import { quotesSpecification } from './generated/skills/failure-attribution/attribution/index.ts';
import { HISTORY_DIRECTORY } from './device-history.ts';
import { CHECKPOINT_FILE } from './booking.ts';
import { inBatches } from './batch-runs.ts';
import { isRecord, isScopeFile } from './text.ts';
import { ANSWERS_DIRECTORY } from './answer.ts';
import { ATTRIBUTION, labelOf } from './generated/vocabulary.ts';
import { checkReturnsFormat } from './returns-format.ts';
import { jobSeconds } from './profile.ts';
import { endedAtLimit, hasOutput, jobOf, MAX_WHOLE_RUNS, unjudgedTogether, wholeBooks, type WholeRun } from './whole-run.ts';
import type { DeviceDefect } from './device-defect.ts';

/** The names the artifacts of a plan run carry inside its directory ('.' for the first run, rework-<n>, reopen-<n>, renew-<n>, deliver-<n> after it). */
export const PLANS_PREFIX = 'plans-';
export const NOTES_DIRECTORY = 'notes';
/** Where the subagent of a failure analysis writes its own copy of the conclusion (workflows/compile-flow.js gives it `analysis/<index>.json` as its output). */
export const ANALYSIS_DIRECTORY = 'analysis';
export const MERGE_PREFIX = 'merge-';
export const RETURNS_PREFIX = 'returns-';
export const DELIVERY_PREFIX = 'delivery-';
/** A run for delivery: cases that have passed run there once more, all in one workbook or in as few as hold them. */
export const DELIVER_PREFIX = 'deliver-';
/** What a round had merged under a booking that is over and that had not run (tools/pipeline.ts, rebook), numbered from 1. */
export const BOOKING_PREFIX = 'booking-';
/** The plans as they passed in the workbooks before the whole run, by the number of the case (tools/pipeline.ts, openWhole): those are delivered where no whole run passes. */
export const WHOLE_PLANS_DIRECTORY = 'whole-plans';
/**
 * What a compile keeps in its work folder beside its open record, its state with the checkpoint and its two downloaded runs: the directories of the
 * pipeline by name, and those of its rounds by prefix. A delivery is not among them: it is what the member was handed, and it stays where it was made.
 */
export const COMPILE_DIRECTORIES = ['cases', 'tasks', NOTES_DIRECTORY, ANALYSIS_DIRECTORY, READS_DIRECTORY, HOST_READS_DIRECTORY, HISTORY_DIRECTORY, ANSWERS_DIRECTORY, WHOLE_PLANS_DIRECTORY];
export const ROUND_PREFIXES = [PLANS_PREFIX, MERGE_PREFIX, RETURNS_PREFIX, BOOKING_PREFIX, 'rework-', 'reopen-', 'renew-', DELIVER_PREFIX];
/** What the Hub said of a merge it judged none of the cases of against, nor all of them, when their plans had gone in twice (tools/open-merge.ts writes it into the directory of the merge). */
export const UNJUDGED_FILE = 'unjudged.json';
/** Where a compile that is no longer gone on with is kept, numbered from 1. */
export const SET_ASIDE_PREFIX = 'previous-compile-';

/** What this module reads of a pipeline state; the types of tools/pipeline.ts satisfy it. */
export interface CaseView {
  k: string; autoid: string; title: string; plan: { index: string; item: string }; recompose?: { item: string }; stage: string;
  stopped?: string; stop_kind?: StopKind; /** What the last writer said of the obstacle, where it handed back that it was blocked. */ writer_said?: string; /** The kind of check that it named as lacking. */ lacks?: string; excluded?: string; run_index?: string; device_rounds?: number; review?: string[];
  /** The case is not in the run the compile is at: it passed in the run with these returns. `whole`: its workbook passed as a whole there, and is what is delivered. */
  passed_in?: string; whole?: true;
  /** The batch of the compile the case is in, and the part of it, where the batch was taken apart or its cases run with those of others. */
  batch?: number; part?: number;
  /** It passed before the last renewal, and nobody has changed its plan. Until it is left out of the run (reopen), it stands as `passed_already` in the counts. */
  passed_before?: string;
  /** It failed in the run with these returns, in this round, before the rest of the round was opened anew: it is not in the run the compile is at, and one of the failures of the round. */
  failed_in?: string;
  /** Rounds that ended for the case without a run: the audit had sent its plan back twice, or no writer had left a new one that the checks take. `next_round`: this one did, or a call for the case brought no answer in it, and the next one has the case in it again. */
  audit_rounds?: number; unwritten_rounds?: number; next_round?: true;
  /** Runs that say nothing of the case: the executor sent the devices nothing of its plan, or its checks were given the output of other commands. Three of a kind end it, and `gave_up` says why (tools/pipeline.ts, rework). */
  unsent_rounds?: number; misread_rounds?: number; gave_up?: string;
  /** What an audit found against the plan that the case went to the devices with (tools/pipeline.ts, goesWithAdvice). */
  audit_advice?: string;
  /** Why no plan that was written for that took the place of the one that had passed (tools/pipeline.ts, backToPassed). */
  went_back?: string;
  /** Its record is on its way to a new recomposition run (tools/pipeline.ts, takeRecordsAlong). `taken`: as it was accepted before. `plan`: its plan waits for that, finished or handed in. `passed`: that had passed on the devices. `waits`: the case is out for this, and is so again when the Hub has the record. */
  after_record?: { taken?: true; plan?: 'ready' | 'handed_in'; passed?: true; waits?: string }; hand_in?: unknown;
  /** Its plan was taken along by a renewal, and no writer has had it since. `device_passed`: that plan has passed on the devices. */
  taken_along?: true; device_passed?: boolean;
  /** It waits for a place: its audit has not been handed to anybody, or its record goes to the Hub with those of others. */
  audit_waits?: boolean; deferred_record?: unknown;
  /** It has a finished plan, which its writer was given for what came back meanwhile (tools/pipeline.ts, hear). */
  finished?: object;
  /** The digest of its finished plan. */
  ready_sha256?: string;
  /** False where its record has still to be taken by the Hub. Not there where a case stopped before it had one, and in what an earlier version wrote: there a writer was sent only once the Hub had taken it. */
  record_accepted?: boolean; attempts?: { write?: number };
  /** The commands that the devices refused, by their place in the tree, of which a writer of the case was told. */
  told_refused?: string[];
  prior?: Array<{ plans: string; returns: string; notes?: string; /** Its checks were given the output of other commands. */ misread?: true }>;
  /** The user's words by which the failure of the case is a defect of the device: it is out for that (CLOSING.ruled_defect). */
  defect_ruled?: string[];
  /** What its runs showed of the device where it is out for that (CLOSING.device_defect; functions/device-defect.ts). `again`: its plan runs again as it is, because the analysis of a failed run laid that on the device. A pass alone does not end it. */
  device_defect?: DeviceDefect; again?: object;
  /** What kept the plan of a case that was closed before from running again (tools/pipeline.ts, renew). */
  not_again?: NotAgain;
  /** The user's decisions on the case, from scope.md, that the last subagent sent to recompose or write it was told. */
  told?: string[];
  /** The last collection of plans of the round, by its number, before the finished plan of the case went to a writer again (tools/pipeline.ts, hear). No workbook with the case is made from that one or an earlier one. */
  uncollected?: number;
}
export interface StateView {
  schema: string; width?: number; recompose_run: string; plan_run: string; plan_dir: string; open?: string;
  volume?: { n: number; result?: 'passed' | 'failed' }; whole?: WholeRun; whole_aside?: string[]; recomposed_together?: { run: string; record: string; before: string[] }; rounds?: number; plan_history?: Array<{ run: string; dir: string }>; renewed?: number; same_documents?: string[]; cases: CaseView[];
}

export interface ReturnRow {
  k: string; autoid: string; title: string; /** The plan index: the name of the case's plan file and of its notes file. */ index: string;
  verdict: string; failed: boolean; unjudged: boolean;
  /** The runner had reported a verdict that the Hub cannot prove (delivery.ts, isUnproven): there is nothing in it to analyse. */ unproven?: true;
  /** Whether the row has device output to read (a log or a session), which a failure note has to quote. */ output: boolean;
  /** The log of the row, relative to its returns directory, or null. */ log: string | null;
  /** The returns directory of the batch the row ran in: its log, its sessions and its index.json are there. */ returns: string;
  /** The last round the case may come to, counted with the rounds it had under an earlier pack: those do not use up the ones it has now. A run of a plan as it is uses none, and lies behind the limit that it has. */ round_limit: number;
  /** The item file of the case in the plan run these returns belong to: it names the item the case's plans are filed under. */ item_file: string;
  /** The directory of that plan run, where it is not the one the compile is at. */ plan_dir?: string;
  prior: Array<{ plans: string; returns: string; notes?: string }>;
  /** Of the run of all cases in one workbook: how many ran in it, and how many stood in the workbook in which this plan passed before, unless it was written since. */ whole?: { cases: number; before?: number };
  /** Of a failed run without an analysis (tools/pipeline.ts, forAnalysts): the log of the case in another run of the compile, in which the same plan passed. */ passed_log?: string;
  /** That run was made under other rules of the executor than this one (executor-rules.ts). */ passed_other_rules?: true;
  /** The plan failed so before, and the analysis of that run laid it on the device: the program counts this one, and nobody analyses it (functions/device-defect.ts, failedAgain). */ counted?: true;
}
export interface ResidueCheck { device: string; line: string; out: string }
export interface Position {
  schema: 'compile-position@1';
  /** Whether the card of the user's words (scope.md) is in the working directory: no task file is written without it. */
  scope_card: boolean;
  /** `other_cases`: this launch names other cases than the compile was opened for (there when the caller says what the launch names, as pipeline.ts position always does). */
  opened: { exists: boolean; record: Record<string, unknown> | null; other_cases?: true; /** This launch names other specifications than the compile was opened with, or none where it has some. */ other_specifications?: true; /** The file in which this launch names them cannot be read, or has no name in it. */ specifications_unread?: true; /** Why the open tool would not take that file (tools/pipeline.ts, position). */ specifications_refused?: string };
  downloads: { recompose: boolean; plan: boolean };
  /** The cases of the mind map that are not compiled for want of a number of their own, as the plan run has them (functions/project.ts). */
  left_out_of_map?: OfMap;
  /** What the search for specifications came to, where the user named none and the compile is bound to what it found (specification-search.ts). */
  specifications?: SearchResult;
  checkpoint?: Record<string, unknown>;
  state: null | {
    judge: 'model';
    recompose_run: string; plan_run: string; plan_dir: string; open: string; round_dir: string;
    /** The booking that the round is under, and the test environment it is written for. */
    booking?: string; bed?: string;
    /** Newer revisions of the documents of the devices that say what those of the round say (tools/pipeline.ts, renew). */
    same_documents?: string[];
    limits: { device_rounds: number; volumes: number };
    /** How many subagents the pipeline has at work at a time (its recomposers, writers and auditors); the workflow has no more failure analyses at work than that. */
    width: number;
    volume: { n: number; result?: 'passed' | 'failed' } | null;
    /**
     * The run of all cases in one workbook (functions/whole-run.ts). `due`: there are several workbooks to deliver and it has not begun; `gathered`: one recomposition run has the records of all cases for it. `under_way`: it has begun and has no
     * result; where every case passes it is over. `cut`: the executor ended the run that is back at its time limit.
     */
    whole: { n: number; of: number; result?: 'failed' | 'none'; due?: true; /** There was none because the Hub gave no judgement of the records of all cases: a launch that finds it so asks once more before it delivers. */ again?: true; gathered?: true; under_way?: true; /** How many workbooks its cases are in. */ books?: number; cut?: true; /** The items of the cases that were written again since the first of these runs. */ written?: string[] } | null;
    /** How long one job may run on the executor, in seconds. */
    job_seconds: number;
    counts: { cases: number; in_play: number; ready: number; /** Of the cases in play, those the plan run of this round has: the others passed in an earlier one. */ in_run: number; stopped: number; excluded: number; /** Left out of this round alone, because the audit sent their plans back, no writer left one that the checks take, or a call brought no answer: the next round has them again. */ next_round?: number; unfinished: number; /** Whose plan runs again as it is (functions/device-defect.ts). */ runs_again?: number; /** Of the unfinished ones, those whose record was at the Hub when the last command ended (handInCut): the next one asks for its answer again. */ asked_again?: number; /** Ready since their batch went to the devices without them: they run in a run opened for them. */ left_over?: number; /** Of the excluded ones, those that a renewal takes in again: how they ended is not settled by the device, the manual or the user. */ unsettled?: number };
    device_rounds: number;
    stopped: Array<{ k: string; autoid: string; reason: string }>;
    /** The registered causes of a failure with their labels: the hand-back of a failure analysis takes one of these codes. */
    attribution_codes: Array<{ code: string; label: string }>;
    /** The cases that are out of the compile, with the reason each was left out. */
    excluded: LeftOut[];
    /** Where a compile delivers nothing: how its cases ended, as a delivery would say it (countsSaid and listLines of delivery.ts). */
    undelivered?: string[];
    /** The review notes of the cases still in play (collect puts them in the final report). */
    reviewed: Array<{ autoid: string; notes: string[] }>;
    /** Where the plans are collected to next: a collection never goes into a directory that holds one. */
    plans: { dir: string; latest?: string };
    /** The merge of the batch the round is at. `batch` is its number when the compile has more than one: the merge tool is given it. */
    merge: { dir: string; run: string | null; refused: string | null; in_progress?: boolean; /** The merge run of a merge that is under way: the Hub may have sent its workbook to the devices. */ started?: string; /** The collection that a merge under way was begun with: a later one can lack a plan of it. */ plans?: string; batch?: number; /** How many cases run with it. */ cases?: number; /** Its cases that do not run with it, where it goes to the devices while others are still written. */ without?: string[]; /** Those of them that are still written. */ unwritten?: string[]; /** While others are still written: the batch that was asked about can go to the devices as it is now. */ can_go?: true; /** The run that is opened for it now takes the place of one that the Hub sends no more. */ in_place?: true; /** While this batch is on the devices: the next one of the round, whose merge has not begun. */ ahead?: { dir: string; batch: number; without?: string[] } };
    /** The merge run of every round that has one, oldest first. */
    merge_runs: string[];
    /** What the Hub said of the merge of the batch the round is at, where it gave no judgement of it: the batch is to be taken apart (tools/pipeline.ts apart). */
    unjudged?: string;
    /** The cases that wait for a judgement with what is finished of them (WAITS), those whose ruling is gone from scope.md (rulingGone), and those the user has decided on since they were left out (decidedSince). They are among the excluded: the round goes on without them. */
    waiting?: Array<{ k: string; autoid: string; reason: string; decided?: true }>;
    /** The excluded cases whose failure the user has ruled a defect of the device since they were left out (ruledSince). */
    ruled_since?: string[];
    /** The returns that are there, by their digest, while a finished plan that waits for the devices has not been held against them (tools/pipeline.ts, hear). No batch is merged before that. */
    unheard?: string;
    delivery: { dir: string };
    /**
     * The device returns of the batch the round is at: where they go next, and what was not sent. `done` is set once every batch of the round has come
     * back, to the directory of its first batch; the rows are then those of all the batches. `batches` counts them when the compile has more than one.
     */
    returns: { dir: string; done: string | null; /** The batch that was asked about (`batch` of the input) is back. */ back?: true; /** What did not pass in the batches that are back, while others of the round are not. */ so_far?: ReturnRow[]; batches?: { all: number; back: number }; unsent?: boolean; /** The batches that wait behind the others because the Hub did not send them, with what it said. */ not_sent?: Array<{ batch: number; run: string; cases: string[]; facts: Array<{ fact: string; next_action: string }> }>; /** The cases of the workbook, where it was not sent or a stop has told of one that was not. */ cases?: string[]; /** Something is left to go on with where the user goes on without them. */ can_leave?: true; /** The user goes on without it: a stop had told of it, and this launch was given the word. */ told?: true; /** Its merge run is so old that the Hub sends nothing of it any more, or was refused for good. */ old?: true; /** The Hub sends nothing of its merge run any more, which this launch has opened in the place of another such one. */ no_more?: true; /** A launch ended while it wrote what came of the last hand-in: that is still to be fetched, and nothing is to be handed in before it. */ cut?: true; /** The directory of the last attempt that was read, where its jobs did not reach a device. */ last?: string; unsent_facts?: Array<{ fact: string; next_action: string }>; /** The job of the last submission that was not sent: what an administrator looks its state up by. */ unsent_job?: string; passed: number; all_passed: boolean; rows: ReturnRow[] };
    residue_checks?: { booking: string; inventory: string; bed?: string; checks: ResidueCheck[] };
    notes: { dir: string; have: string[] };
  };
}

const RUNNING = new Set(['queued', 'recomposing', 'accepted', 'writing', 'auditing']);
/**
 * The record of the case is at the Hub, or was there when the command ended that had handed it in: what the Hub said of it is not known, and the case is not at its end. The next command hands the record in again (tools/pipeline.ts, handInAgain).
 * Until 3.43.2 such a case stood as stopped, and only one that a renewal had taken along was told from those that the Hub gives no answer for.
 */
export const handInCut = (c: { stage: string; after_record?: { taken?: true }; hand_in?: unknown }): boolean => c.hand_in !== undefined && (c.stage === 'recomposing' || c.stage === 'stopped' && c.after_record?.taken === true);

/**
 * A batch that can go to the devices while cases of the round are still written. `without`: those of its cases that do not run with it. `unwritten`: those of them that are still written. A batch goes without
 * these only where the devices would stand idle: the last writers of a round, 3 cases of 75, one in each of three batches, held 71 finished ones back for over an hour (2026-12-24).
 */
export interface SettledBatch { batch: number; without: string[]; unwritten: string[] }
const unfinished = (c: CaseView): boolean => RUNNING.has(c.stage) || handInCut(c);
/**
 * Whether a case in play belongs to the run the compile is at. Any other has passed in an earlier run with the plan it has, or failed in this round before the rest of it was opened anew. What is left of a
 * round is asked with this rule alone, here and in tools/pipeline.ts (rework, reopen): where no case in play is in the run, the round is over, whatever became of the merge of its last cases. Three steps that
 * asked it each in its own way did not agree on a round whose cases had all gone to the devices while others were written, and every launch stopped at the same place (2026-12-24).
 */
export const inRun = (c: Pick<CaseView, 'passed_in' | 'failed_in'>): boolean => c.passed_in === undefined && c.failed_in === undefined;
type Named = Pick<CaseView, 'autoid' | 'plan' | 'recompose'>;
/** The names a section of scope.md can give a case by. */
export const namesOf = (c: Named): Set<string> => new Set([c.autoid, c.plan.item, c.recompose?.item ?? ''].filter(Boolean));
/**
 * Whether a case is out because the user had ruled its failure a defect of the device, and scope.md (`card`) holds that ruling no more. It is taken up again like a case that waits, once the others have ended, here and in
 * tools/pipeline.ts (takeUp).
 */
export const rulingGone = (c: Named & Pick<CaseView, 'stage' | 'excluded'>, card: string): boolean => c.stage === 'excluded' && c.excluded === CLOSING.ruled_defect && !deviceDefectRulings(card, namesOf(c)).length;
/** What the user has decided on a case, in its own section of scope.md (`card`). What stands there on the whole mind map is no word on the one thing a case is left out for. */
export const decisionsOn = (c: Named, card: string): string[] => extractScopeUserRulings(card, namesOf(c), '').flatMap(({ target, ruling }) => (target === '' ? [] : [ruling]));
/**
 * Whether a decision of the user speaks for a case against staying out with this closing. Against a conflict any decision does: the case does not leave for it either. Against any other closing it takes one that the case has
 * not been worked on with (`told`), also against what the manual and the device both call unsupported, for that ends a case all the same. So no case comes back by the words it left with.
 */
export const decidedOn = (c: Named & Pick<CaseView, 'told'>, closing: string | undefined, card: string): boolean => { const now = decisionsOn(c, card); return leftForConflict(closing) ? now.length > 0 : now.some((words) => !c.told?.includes(words)); };
/**
 * Whether the user has decided on a case since it was left out. It is taken up again as one is whose ruling is gone, and with new rounds, here and in tools/pipeline.ts (takeUp). Until 2026-12-24 a decision was read at a
 * renewal alone, and a case that the user had decided on stayed out at every launch before that. A case that waits for an answer goes on in any case, and the ruling that a failure is a defect of the device has words of its own.
 */
export const decidedSince = (c: Named & Pick<CaseView, 'stage' | 'excluded' | 'stop_kind' | 'next_round' | 'told'>, card: string): boolean => c.stage === 'excluded' && !c.next_round && c.excluded !== CLOSING.ruled_defect && !WAITS.has(c.stop_kind) && decidedOn(c, c.excluded, card);
/**
 * The cases that are out for another reason and whose failure the user has ruled a defect of the device since. No other step asks that once the others have ended: tools/pipeline.ts (takeUp) takes the ruling into the
 * state, and the report has the user's words. The newest run of such a case is a failure, as takeUp asks it to be.
 */
async function ruledSince(state: StateView, card: string): Promise<CaseView[]> {
  const out = state.cases.filter((c) => c.stage === 'excluded' && c.excluded !== CLOSING.ruled_defect && !c.next_round && deviceDefectRulings(card, namesOf(c)).length), last = new Map<string, string>();
  for (const round of out.length ? roundDirectories(state).reverse() : []) for (const [autoid, { row }] of roundRows(await roundReturns(round))) if (!last.has(autoid) && row.not_executed === undefined) last.set(autoid, String(row.verdict));
  return out.filter((c) => last.get(c.autoid) === 'fail');
}
/** Why a case is out for a conflict, in the sentence of the analysis that set its test case against the manual or a specification. */
async function conflictOf(state: StateView, c: CaseView): Promise<string> {
  for (const round of roundDirectories(state).reverse()) {
    const kept = await readJson(join(round, NOTES_DIRECTORY, `${c.plan.index}.json`)), note = isRecord(kept) && isRecord(kept.cases) ? kept.cases[c.autoid] : undefined;
    if (isRecord(note) && isRecord(note.author_conflict)) return readableSentence(typeof note.root_cause === 'string' ? note.root_cause : undefined) ?? CLOSED_CAUSE[quotesSpecification(String(note.author_conflict.reference)) ? 'conflict_specification' : 'conflict_manual'];
  }
  return ATTRIBUTION_CAUSE.author_input;
}
/**
 * A case that is out of a compile that delivers nothing, and how a delivery would have it. Where no stop ended it, its cause is the sentence that a delivery would give (rootCause of delivery.ts), from its newest analysis or its closing. It can have
 * run before the compile went on under a newer pack. There is no report then: how often the plan of a defect ran stands behind its cause.
 */
async function outWithCause(state: StateView, c: CaseView): Promise<{ out: LeftOut; row: Unpassed }> {
  const kept = (await Promise.all(roundDirectories(state).map(async (round) => roundRows(await roundReturns(round).catch(() => [])).get(c.autoid)))).filter((found) => found !== undefined && found.row.not_executed === undefined).length, ran = kept || (c.device_rounds ?? 0), out: LeftOut = { ...leftOut(c), ...(ran ? { ran: true as const } : {}) }, written = defectWritten(c.excluded);
  const closing = leftForConflict(c.excluded) ? 'author_conflict' as const : leftAsUnsupported(c.excluded) ? 'unsupported' as const : c.excluded === CLOSING.ruled_defect ? 'ruled_defect' as const : leftAsDefect(c.excluded) ? 'device_defect' as const : leftUnsolved(c.excluded) || usedRounds(c) >= MAX_ROUNDS ? 'authoring_failure' as const : undefined;
  const outcome: CaseOutcome = { autoid: c.autoid, status: 'unrun', history: [], ...(ran ? { ran_before: ran } : {}), ...(closing ? { closing } : {}), ...(written === undefined ? {} : { written }), ...(closing === 'ruled_defect' ? { ruling: { words: c.defect_ruled ?? [] } } : {}) };
  const said = (cause: RootCause) => ({ out: { ...out, cause: cause.sentence, ...(cause.by === 'model' ? { judged: true as const } : {}) }, row: unpassedRow(outcome, closing === 'device_defect' && c.device_defect ? { ...cause, sentence: cause.sentence + defectRunsSaid(c.device_defect) } : cause, c.title) });
  if (c.stopped !== undefined) return { out, row: unpassedRow(outcome, { sentence: out.cause!, by: out.judged ? 'model' : 'program', ...(out.compile_fault ? { compile_fault: true } : {}) }, c.title) };
  if (closing === 'author_conflict') return said({ sentence: await conflictOf(state, c), by: 'model' });
  let notes: Notes = { cases: {} };
  for (const round of roundDirectories(state).reverse()) {
    const kept = await readJson(join(round, NOTES_DIRECTORY, `${c.plan.index}.json`)), note = isRecord(kept) && isRecord(kept.cases) ? kept.cases[c.autoid] : undefined;
    if (!isRecord(note)) continue;
    try { notes = readNotes({ cases: { [c.autoid]: note } }, [c.autoid]); } catch { /* A note that a delivery cannot read says nothing in a reply either. */ }
    break;
  }
  return said(rootCause({ notes }, outcome));
}
/** Whether a case runs in this round: its plan is ready, it is in the run, and it has not passed before a renewal. */
const runsNow = (c: CaseView): boolean => c.stage === 'ready' && inRun(c) && c.passed_before === undefined;
const casesOfRow = (rows: ReadonlyArray<Record<string, unknown>>, batch: number): string[] => rows.flatMap((row) => (Number(row.batch) === batch && Array.isArray(row.cases) ? row.cases.map(String) : []));
/** The batches of a round (its open record) that are settled while others are not. None where the compile is one batch. */
export function settledBatches(cases: readonly CaseView[], open: unknown): SettledBatch[] {
  const listed = isRecord(open) && inBatches(open) && Array.isArray(open.batches) ? open.batches.filter(isRecord) : [];
  if (!listed.length || !cases.some(unfinished)) return [];
  const byId = new Map(cases.map((c) => [c.autoid, c]));
  // As long as a case waits for its turn the others of its batch may as well. A case that is left out runs later in a run of its own, so of three that are to run two at least have to be ready.
  const last = !cases.some((c) => c.stage === 'queued' || c.stage === 'accepted' || c.stage === 'auditing' && c.audit_waits || c.stage === 'recomposing' && (c.deferred_record !== undefined || c.hand_in !== undefined));
  // Where a few cases of a batch went to a writer for a command that the devices refused, the plans beside them that do not send it are not held up. Where most of a batch did, it goes as one: 136 of the 139 plans of a real compile did, and
  // almost every batch of them was cut in two.
  return listed.flatMap((row) => {
    const ids = Array.isArray(row.cases) ? row.cases.map(String) : [], here = ids.flatMap((id) => byId.get(id) ?? []), run = new Set(here.filter(runsNow).map((c) => c.autoid)), late = here.filter(unfinished), told = here.filter((c) => c.told_refused?.length).length, apart = late.every((c) => c.finished !== undefined) && here.filter((c) => run.has(c.autoid) && !c.told_refused?.length).length >= 2 * told;
    return !run.size || late.length > 0 && (!last && !apart || run.size < 2 * late.length) ? [] : [{ batch: Number(row.batch), without: ids.filter((id) => !run.has(id)), unwritten: late.map((c) => c.k) }];
  });
}

async function readJson(path: string): Promise<unknown> {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; }
}
async function numbered(directory: string, prefix: string): Promise<Array<{ n: number; dir: string }>> {
  const names = await readdir(directory).catch(() => [] as string[]);
  return names.flatMap((name) => {
    const found = name.startsWith(prefix) ? /^[1-9][0-9]*$/.exec(name.slice(prefix.length)) : null;
    return found ? [{ n: Number(found[0]), dir: join(directory, name) }] : [];
  }).sort((a, b) => a.n - b.n);
}

/** The directories of a round under one prefix, by attempt and by batch: `<prefix><n>` is batch 1 (or the only batch), `<prefix><n>-b<k>` batch k. */
async function batchDirs(round: string, prefix: string): Promise<Array<{ n: number; batch: number; dir: string }>> {
  const names = await readdir(round).catch(() => [] as string[]);
  return names.flatMap((name) => {
    const found = name.startsWith(prefix) ? /^([1-9][0-9]*)(?:-b([1-9][0-9]*))?$/.exec(name.slice(prefix.length)) : null;
    return found ? [{ n: Number(found[1]), batch: found[2] === undefined ? 1 : Number(found[2]), dir: join(round, name) }] : [];
  }).sort((a, b) => a.batch - b.batch || a.n - b.n);
}
const dirOfBatch = (round: string, prefix: string, n: number, batch: number): string => join(round, `${prefix}${n}${batch === 1 ? '' : `-b${batch}`}`);

/** How long a merge run is handed in again: the Hub refuses to send a workbook when the deadline of its run is over, counted from the opening of the run, and an hour is kept for the hand-in itself. */
export const SENT_WITHIN_MS = REQUIREMENTS.effects.find((one) => one.id === 'submit_verified_workbook')!.deadline_ms - 3_600_000;
/** `without`: the cases of the batch that the merge that went out was made without (open-merge.ts --without). `plans`: the collection that a merge under way takes its plans from. */
interface BatchMerge { batch: number; run: string | null; latest: { n: number; dir: string } | undefined; refused: string | null; inProgress: boolean; started?: string; without?: string[]; plans?: string; /** When its merge run was opened. */ opened?: number; /** The Hub sends the workbook of its merge run no more, and the batch gets a new run. */ over?: true }
/** What a round directory kept of the merges for a plan run, batch by batch: the merge run of the latest attempt that has one, a refusal that came after it, and an unfinished checkpoint. */
async function mergesOf(round: string, planRun: string): Promise<BatchMerge[]> {
  const out = new Map<number, BatchMerge>();
  for (const attempt of await batchDirs(round, MERGE_PREFIX)) {
    const kept = out.get(attempt.batch) ?? { batch: attempt.batch, run: null, latest: undefined, refused: null, inProgress: false };
    const made = await readJson(join(attempt.dir, 'open-merge.json'));
    if (isRecord(made) && made.schema === 'open-merge@1' && made.plan_run === planRun && typeof made.merge_run === 'string') { kept.run = made.merge_run; kept.refused = null; kept.opened = typeof made.opened_at === 'string' ? Date.parse(made.opened_at) : (await stat(join(attempt.dir, 'open-merge.json'))).mtimeMs; if (typeof made.plans === 'string') kept.plans = made.plans; else delete kept.plans; if (Array.isArray(made.without)) kept.without = made.without.map(String); else delete kept.without; }
    else if (existsSync(join(attempt.dir, 'refused.json'))) kept.refused = join(attempt.dir, 'refused.json');
    kept.latest = { n: attempt.n, dir: attempt.dir };
    out.set(attempt.batch, kept);
  }
  for (const kept of out.values()) {
    const dir = kept.latest!.dir;
    if (existsSync(join(dir, 'open-merge.json')) || existsSync(join(dir, 'refused.json')) || existsSync(join(dir, UNJUDGED_FILE))) continue;
    const state = await readJson(join(dir, 'merge-state.json'));
    // Under way from the moment the Hub judged the plans of this directory correct: the steps after that go on with those plans. A checkpoint from before
    // that (the batch's plan run was opened, its plans were refused or never answered) is not gone on with: the next merge collects the plans as they are now.
    kept.inProgress = isRecord(state) && state.schema === 'open-merge-state@1' && state.plan_run === planRun && typeof state.step === 'string' && state.step !== 'start_plan_run' && state.step !== 'submit_plan';
    if (!kept.inProgress || !isRecord(state)) continue;
    if (typeof state.merge_run === 'string') kept.started = state.merge_run;
    if (typeof state.plans === 'string') kept.plans = state.plans;
    if (kept.run === null && Array.isArray(state.without)) kept.without = state.without.map(String);
  }
  return [...out.values()].sort((a, b) => a.batch - b.batch);
}

/** Whether the workbook of a batch may be on the devices: its merge run is open. */
const wentOut = (merges: readonly BatchMerge[], batch: number): boolean => merges.some((merge) => merge.batch === batch && (merge.run !== null || merge.started !== undefined));
/** The batches of the round whose merge run is open and that are not back. */
async function batchesSent(state: Pick<StateView, 'plan_dir' | 'plan_run'>): Promise<number[]> {
  const round = roundDirectory(state.plan_dir), back = new Set((await roundReturns(round)).map((one) => one.batch)), merges = await mergesOf(round, state.plan_run);
  return merges.map((one) => one.batch).filter((batch) => wentOut(merges, batch) && !back.has(batch));
}
/**
 * Those of them that are out for their test execution, as far as the files say: while one is, the Hub refuses every read of the test environment. One that the Hub did not send is not out until its plans
 * go in once more, and the checkpoint names the directory for the returns of that hand-in before it is made.
 */
export async function batchesOut(state: Pick<StateView, 'plan_dir' | 'plan_run' | 'plan_history'>): Promise<number[]> {
  const sent = await batchesSent(state), round = roundDirectory(state.plan_dir), unsent = sent.length ? await roundUnsentBatches(round) : null;
  if (!unsent?.size) return sent;
  const attempts = await batchDirs(round, RETURNS_PREFIX), checkpoint = await readJson(join(roundDirectories(state)[0]!, CHECKPOINT_FILE));
  const { unsent_tries: tries, relaunch_resubmits: resubmits, unanswered } = isRecord(checkpoint) ? checkpoint : {}, runs = new Map((await mergesOf(round, state.plan_run)).map((merge) => [merge.batch, merge.started ?? merge.run]));
  const again = [...(isRecord(unanswered) ? Object.values(unanswered) : []), ...Object.values(isRecord(tries) ? tries : {}).map((one) => (isRecord(one) ? one.dir : undefined)), ...Object.values(isRecord(resubmits) ? resubmits : {})];
  return sent.filter((batch) => {
    const last = attempts.filter((one) => one.batch === batch).at(-1);
    const refused = unsent.get(batch);
    // The refusal of the merge run before the one that the batch has now says nothing of this one.
    return last === undefined || refused?.dir !== last.dir || typeof refused.index.run === 'string' && refused.index.run !== runs.get(batch) || again.includes(dirOfBatch(round, RETURNS_PREFIX, last.n + 1, batch));
  });
}
/**
 * The batch that is out, for whoever is refused a read meanwhile: the Hub says that a job is at work, and not how long it takes. `since`: when its merge run was opened, or, where the Hub had not sent it then, when that was noted before it went in once more. `until`: about when it is over, where
 * runs of the compile are back that say how long they took (`ran` of download-returns.ts, which counts from the same moment): as long for each case as in these. `limit`: how many seconds a job may run on the executor. Null where none is out, or nothing says since when.
 */
export async function batchOut(state: Pick<StateView, 'plan_dir' | 'plan_run' | 'plan_history'>): Promise<{ since: number; until?: number; limit: number } | null> {
  const [batch] = await batchesOut(state), round = roundDirectory(state.plan_dir), merge = (await mergesOf(round, state.plan_run)).find((one) => one.batch === batch), unsent = (await roundUnsentBatches(round)).get(batch!);
  const record = merge && await readJson(join(merge.latest!.dir, merge.inProgress ? 'merge-state.json' : 'open-merge.json')), opened = isRecord(record) ? Date.parse(String(record.opened_at)) : NaN;
  if (Number.isNaN(opened)) return null;
  const since = unsent === undefined ? opened : Math.max(opened, (await stat(join(unsent.dir, 'index.json'))).mtimeMs);
  const back = (await Promise.all(roundDirectories(state).map(async (dir) => Promise.all((await roundReturns(dir).catch(() => [])).map((one) => jobOf(one.dir)))))).flat().flatMap((job) => (job?.seconds ? [{ seconds: job.seconds, cases: job.rows.filter(hasOutput).length }] : [])).filter(({ cases }) => cases > 0);
  const all = (what: 'seconds' | 'cases'): number => back.reduce((sum, one) => sum + one[what], 0), cases = Number((record as Record<string, unknown>).items);
  return { since, limit: jobSeconds(await readJson(join(state.plan_dir, 'sources', 'profile.json'))), ...(back.length && cases > 0 ? { until: since + cases * all('seconds') / all('cases') * 1000 } : {}) };
}
/**
 * The batches that can go to the devices while cases of the round are still written, the one that is there already first: those whose cases are all done, and those of which the last cases are still written
 * (`partly`), the one with the most to run first.
 */
export async function batchesToSend(state: StateView): Promise<{ settled: number[]; partly: number[] }> {
  const open = state.volume || !state.cases.some(unfinished) || !state.open ? null : await readJson(state.open), can = settledBatches(state.cases, open);
  if (!isRecord(open) || !inBatches(open)) return { settled: [], partly: [] };
  const round = roundDirectory(state.plan_dir), back = new Set((await roundReturns(round)).map((one) => one.batch)), merges = await mergesOf(round, state.plan_run), out = await batchesSent(state);
  // A workbook that was made ready ahead of its turn has a plan in it that has been given up since: the batch is merged anew.
  const givenUp = (batch: number): boolean => { const ids = casesOfRow(open.batches as Record<string, unknown>[], batch); return state.cases.some((c) => ids.includes(c.autoid) && unfinished(c) && c.finished !== undefined); };
  const left = can.filter((one) => !back.has(one.batch) && !out.includes(one.batch)), size = (batch: number): number => casesOfRow(open.batches as Record<string, unknown>[], batch).length - left.find((one) => one.batch === batch)!.without.length;
  return { settled: [...out, ...left.filter((one) => !one.unwritten.length).map((one) => one.batch)], partly: left.filter((one) => one.unwritten.length > 0 && !merges.some((merge) => merge.batch === one.batch && !(merge.run === null && givenUp(one.batch)))).map((one) => one.batch).sort((a, b) => size(b) - size(a) || a - b) };
}

/**
 * The directories of the merges of a round that have not run, with what came back for them. Where the Hub has judged against the plans of a batch, or has given no judgement of them, that is dealt with first, and its merge is none of these.
 */
export async function mergesNotRun(state: Pick<StateView, 'plan_dir' | 'plan_run'>): Promise<string[]> {
  const round = roundDirectory(state.plan_dir), back = new Set((await roundReturns(round)).map((one) => one.batch));
  const answered = new Set((await mergesOf(round, state.plan_run)).filter((one) => one.refused !== null || one.run === null && existsSync(join(one.latest!.dir, UNJUDGED_FILE))).map((one) => one.batch));
  return [...await batchDirs(round, MERGE_PREFIX), ...await batchDirs(round, RETURNS_PREFIX)].filter(({ batch }) => !back.has(batch) && !answered.has(batch)).map(({ dir }) => dir);
}

/** The number of the last collection of plans in a round, 0 where there is none. */
export const lastCollection = async (round: string): Promise<number> => (await numbered(round, PLANS_PREFIX)).at(-1)?.n ?? 0;
/**
 * Whether a collection has the plan of a case that it has now. Asked of a case alone that went to a writer after it had a finished plan. The plan is compared and not the number of the collection: plans are collected beside the writers, and one collection had copied the plan of a case that was
 * going back to its writer at that moment, before the number of it could be noted.
 */
async function isCurrent(c: CaseView, collection: string | undefined): Promise<boolean> {
  if (c.uncollected === undefined) return true;
  if (collection === undefined) return false;
  const kept = await readFile(join(collection, `${c.plan.index}.json`)).catch(() => null), goes = c.stage === 'ready' && inRun(c);
  // One that has left since, or does not run now, is not collected any more.
  return kept === null ? !goes : goes && createHash('sha256').update(kept).digest('hex') === c.ready_sha256;
}
/**
 * The cases of a round whose finished plans wait for the devices: each runs in this round, and its batch has not gone out, is not back, and has no answer of the Hub that is dealt with first. A case that its batch went out without waits as well. In a run
 * for delivery none does: each plan of it has passed, or was just written for it.
 */
export async function plansWaiting<T extends CaseView>(state: Omit<StateView, 'cases'> & { cases: T[] }): Promise<T[]> {
  const cases = state.volume ? [] : state.cases.filter((c) => runsNow(c) && c.again === undefined);
  if (!cases.length) return cases;
  const round = roundDirectory(state.plan_dir), back = (await roundReturns(round)).map((one) => one.batch), merges = await mergesOf(round, state.plan_run), open = state.open ? await readJson(state.open) : null;
  const away = new Set([...back, ...merges.filter((one) => wentOut(merges, one.batch) || one.refused !== null || existsSync(join(one.latest!.dir, UNJUDGED_FILE))).map((one) => one.batch)]);
  const listed = isRecord(open) && inBatches(open) && Array.isArray(open.batches) ? open.batches.filter(isRecord) : undefined, gone = new Set([...away].flatMap((batch) => { const without = merges.find((one) => one.batch === batch)?.without ?? []; return (listed ? casesOfRow(listed, batch) : cases.map((c) => c.autoid)).filter((id) => !without.includes(id)); }));
  return cases.filter((c) => !gone.has(c.autoid));
}

/** The batches of a round, by number, whose merge the Hub has judged correct. */
export const mergedBatches = async (round: string, planRun: string): Promise<Set<number>> => new Set((await mergesOf(round, planRun)).flatMap((merge) => (merge.run === null ? [] : [merge.batch])));

/**
 * The run in which the plans of a merge were judged before they went to the devices, by the merge record (open-merge@1) the round keeps for that
 * merge run: the batch's own plan run when the compile ran in batches, else the compile's plan run. A job of that merge names the same run as its
 * plan run. A launch that ended while the plans were handed in left the checkpoint of the merge in the place of its record. Null when the round has
 * neither for this plan run.
 */
export async function judgedPlanRun(round: string, planRun: string, mergeRun: string): Promise<string | null> {
  for (const attempt of await batchDirs(round, MERGE_PREFIX)) for (const [name, schema] of [['open-merge.json', 'open-merge@1'], ['merge-state.json', 'open-merge-state@1']] as const) {
    const made = await readJson(join(attempt.dir, name));
    if (isRecord(made) && made.schema === schema && made.plan_run === planRun && made.merge_run === mergeRun) return typeof made.batch_plan_run === 'string' ? made.batch_plan_run : planRun;
  }
  return null;
}

/** The merge runs of the runs of all cases in one workbook: those of the plan runs since the first of them. */
export async function wholeMerges(state: Pick<StateView, 'plan_run' | 'plan_dir' | 'plan_history' | 'whole'>): Promise<Set<string>> {
  const rounds = state.whole?.n ? [...(state.plan_history ?? []), { run: state.plan_run, dir: state.plan_dir }].slice(state.whole.from) : [];
  return new Set((await Promise.all(rounds.map(({ run, dir }) => mergesOf(roundDirectory(dir), run)))).flat().flatMap((merge) => (merge.run === null ? [] : [merge.run])));
}
/**
 * How far a compile is, for the people who read why it stopped: its cases, those whose recomposition is over and those whose plan is written, those that have passed with the plan they have, and those that are out. A case that waits for an answer is not out,
 * nor is one that comes back because the user has decided on it or has withdrawn a ruling.
 * `together`: all cases are to pass in one workbook, or in as few as hold them, and have not yet. So it is from the beginning of a renewal on where a plan had passed before it: that plan runs once more, however many batches there are.
 */
export interface HowFar { cases: number; recomposed: number; written: number; passed: number; out: number; together?: true }
/**
 * The numbers count what a renewal took along and has not checked again yet: until 3.52.0 a launch that stopped there told people that nothing was done, and everything was in place.
 * `doTheSame`: whether two files hold plans that send and check the same (tools/pipeline.ts).
 */
export async function howFar(state: StateView, doTheSame: (one: string, other: string) => Promise<boolean>): Promise<HowFar> {
  const card = await readFile('scope.md', 'utf8').catch(() => ''), ran = roundRows(await roundReturns(roundDirectory(state.plan_dir))), whole = state.whole !== undefined && state.whole.result === undefined ? state.whole : undefined;
  // A renewal takes along a plan too that had only been handed in, and nobody has audited that one. The finished plan of its case, where there is one, is the plan that ran before it.
  const finished = new Set<CaseView>();
  for (const c of state.cases) if (c.taken_along && (c.stage === 'writing' || c.stage === 'auditing') && await doTheSame(join('cases', c.k, 'ready', `${c.plan.index}.json`), join('cases', c.k, 'plan', `${c.plan.index}.json`))) finished.add(c);
  // What the run says that the case is in stands before what an earlier one said of the same plan. A plan that has passed and only runs once more before the delivery, as where the run of all cases was given up, has passed.
  const planKept = (c: CaseView): boolean => c.after_record?.plan === 'ready' || finished.has(c);
  const passed = (c: CaseView): boolean => planKept(c) ? c.after_record?.passed === true || c.device_passed === true : c.stage === 'ready' && c.failed_in === undefined && c.again === undefined && (c.passed_in !== undefined || (ran.has(c.autoid) ? ran.get(c.autoid)!.row.verdict === 'pass' : c.passed_before !== undefined || c.device_passed === true || whole?.apart[c.k] !== undefined && !whole.written.includes(c.k)));
  // A case that is out stays so while its record is taken along, and what the user has written since counts for it as for any other.
  const standing = state.cases.map((c) => (c.after_record?.waits === undefined ? c : { ...c, stage: 'excluded', excluded: c.after_record.waits }));
  const out = standing.filter((c) => c.stage === 'excluded' && !c.next_round && !WAITS.has(c.stop_kind) && !rulingGone(c, card) && !decidedSince(c, card)).length, ready = state.cases.filter((c) => c.stage === 'ready');
  const together = state.whole === undefined ? state.volume?.result === undefined && (state.cases.some((c) => c.passed_before !== undefined || (planKept(c) || c.stage === 'ready' && c.device_passed === true && c.passed_in === undefined && ran.get(c.autoid)?.row.verdict !== 'pass') && passed(c)) || new Set(ready.map((c) => c.part ?? c.batch ?? 1)).size > 1) : whole !== undefined && !(ready.length > 0 && ready.every((c) => c.passed_in !== undefined || ran.get(c.autoid)?.row.verdict === 'pass'));
  const recomposed = state.cases.filter((c) => c.stage === 'excluded' ? c.record_accepted === true : c.after_record?.taken === true || c.stage !== 'queued' && c.stage !== 'recomposing' && (c.record_accepted ?? (c.stage !== 'stopped' || (c.attempts?.write ?? 0) > 0))).length;
  return { cases: state.cases.length, recomposed, written: state.cases.filter((c) => c.stage === 'ready' || planKept(c)).length, passed: state.cases.filter(passed).length, out, ...(together ? { together: true as const } : {}) };
}
/** Where the work folder keeps the workbooks that went to the devices, by the run of the merge, which is that of their test execution. */
export async function sentWorkbooks(state: Pick<StateView, 'plan_dir' | 'plan_history'>): Promise<Map<string, string>> {
  const kept = new Map<string, string>();
  for (const round of roundDirectories(state)) for (const { dir } of await batchDirs(round, MERGE_PREFIX)) {
    const made = await readJson(join(dir, 'open-merge.json'));
    if (isRecord(made) && made.schema === 'open-merge@1' && typeof made.merge_run === 'string' && typeof made.xlsx === 'string') kept.set(made.merge_run, made.xlsx);
  }
  return kept;
}

type Rounds = { device_rounds?: number; audit_rounds?: number; unwritten_rounds?: number };
/** The rounds a case has used up: those that ran it on the device without a pass, and those in which it did not run, because the audit sent its plan back twice or no writer left a new one that the checks take. */
export const usedRounds = (c: Rounds): number => (c.device_rounds ?? 0) + (c.audit_rounds ?? 0) + (c.unwritten_rounds ?? 0);
/** The last round of a case, in the numbering of its history: the rounds behind it and those it has left. A run that is no device round, and a round under an earlier pack, uses none. */
export const roundLimit = (c: Rounds & { prior?: readonly unknown[] }): number => (c.prior?.length ?? 0) + Math.max(0, MAX_ROUNDS - usedRounds(c));

/** The directory the artifacts of a plan run are kept in: the one that holds its downloaded run. */
export const roundDirectory = (planDir: string): string => dirname(planDir);
/** Every round directory of a compile, oldest first: the earlier plan runs the state remembers, then the current one. */
export const roundDirectories = (state: Pick<StateView, 'plan_dir' | 'plan_history'>): string[] =>
  [...new Set([...(state.plan_history ?? []).map((row) => row.dir), state.plan_dir].map(roundDirectory))];
/** The round directories of the plan runs this compile delivers: those since it last went on under a newer pack (renew). */
export const deliveredRoundDirectories = (state: Pick<StateView, 'plan_dir' | 'plan_history' | 'renewed'>): string[] =>
  [...new Set([...(state.plan_history ?? []).slice(typeof state.renewed === 'number' ? state.renewed : 0).map((row) => row.dir), state.plan_dir].map(roundDirectory))];

const reached = (index: unknown): index is Record<string, unknown> => isRecord(index) && index.schema === 'device-returns@1' && Array.isArray(index.jobs) && ranJob((index.jobs as unknown[]).filter(isRecord)) !== undefined;
const unsentOnly = (index: unknown): index is Record<string, unknown> => {
  if (!isRecord(index) || index.schema !== 'device-returns@1' || !Array.isArray(index.jobs)) return false;
  const jobs = (index.jobs as unknown[]).filter(isRecord);
  return jobs.length > 0 && ranJob(jobs) === undefined && jobs.every((job) => job.ended === 'done' && reachedNoDevice(job.outcome));
};
async function readIndex(dir: string): Promise<unknown> {
  const index = await readJson(join(dir, 'index.json'));
  checkReturnsFormat(index, join(dir, 'index.json'));
  return index;
}

/** Whether the Hub never made a job of a merge run, by the indexes of the returns that were kept beside it. */
const neverHadJob = (kept: readonly unknown[], run: string): boolean => { const own = kept.filter((index): index is Record<string, unknown> => isRecord(index) && index.run === run); return own.length > 0 && own.every((index) => unsentOnly(index) && (index.jobs as unknown[]).filter(isRecord).every((job) => job.job === undefined)); };
/** The indexes of all the returns of a round, in the order in which they were kept. */
const indexesOf = async (round: string): Promise<unknown[]> => Promise.all((await batchDirs(round, RETURNS_PREFIX)).map(({ dir }) => readIndex(dir).catch(() => null)));
/**
 * The merge runs of the delivered rounds of which the Hub never made a job: the export of the Hub has nothing of them. Each with the plan run its workbook was made from, the digest of that workbook, and what the Hub said last of not
 * sending it.
 */
export async function runsWithoutJob(state: Pick<StateView, 'plan_dir' | 'plan_history' | 'renewed'>): Promise<Array<{ run: string; plan_run: string; sha256: string; missing_facts: Array<{ fact: string; next_action: string }> }>> {
  const found = [];
  for (const round of deliveredRoundDirectories(state)) {
    const kept = await indexesOf(round);
    for (const { dir } of await batchDirs(round, MERGE_PREFIX)) {
      const made = await readJson(join(dir, 'open-merge.json')), digest = isRecord(made) ? /^src:([0-9a-f]{64})$/.exec(String(made.workbook))?.[1] : undefined;
      if (!isRecord(made) || made.schema !== 'open-merge@1' || typeof made.merge_run !== 'string' || digest === undefined || !neverHadJob(kept, made.merge_run)) continue;
      const last = kept.findLast((index): index is Record<string, unknown> => isRecord(index) && index.run === made.merge_run)!;
      found.push({ run: made.merge_run, plan_run: String(made.batch_plan_run ?? made.plan_run), sha256: digest, missing_facts: (last.jobs as unknown[]).filter(isRecord).flatMap((job) => (Array.isArray(job.missing_facts) ? job.missing_facts.filter(isRecord) : [])).map((row) => ({ fact: String(row.fact ?? ''), next_action: String(row.next_action ?? '') })) });
    }
  }
  return found;
}

/** The merge runs that a round has a folder for. */
async function mergeRunsOf(round: string): Promise<Set<string>> {
  const runs = new Set<string>();
  for (const { dir } of await batchDirs(round, MERGE_PREFIX)) for (const name of ['open-merge.json', 'merge-state.json']) { const made = await readJson(join(dir, name)); if (isRecord(made) && typeof made.merge_run === 'string') runs.add(made.merge_run); }
  return runs;
}
export interface BatchReturns { batch: number; dir: string; index: Record<string, unknown> }
/**
 * The device returns a round directory holds, one entry for each batch that reached a device: the latest attempt of that batch whose index.json
 * is there and has a job with rows. A compile of one batch has one entry at most. The rows of a round are the rows of all its entries.
 */
export async function roundReturns(round: string): Promise<BatchReturns[]> {
  const out = new Map<number, BatchReturns>(), own = await mergeRunsOf(round), foreign = own.size > 0 || existsSync(`${SET_ASIDE_PREFIX}1`);
  // Newest first, and no further than the first attempt that reached a device: an older attempt of the batch is not read (one written by an earlier version of the pack would be refused).
  for (const attempt of (await batchDirs(round, RETURNS_PREFIX)).reverse()) {
    if (out.has(attempt.batch)) continue;
    const index = await readIndex(attempt.dir);
    // A launch that waited for the devices can still fetch what they brought after its compile was set aside. It is no result of this one, whose workbook would not be sent for it.
    if (foreign && isRecord(index) && typeof index.run === 'string' && !own.has(index.run)) continue;
    if (reached(index)) out.set(attempt.batch, { batch: attempt.batch, dir: attempt.dir, index });
  }
  return [...out.values()].sort((a, b) => a.batch - b.batch);
}

/**
 * The latest device-return attempt of every batch that never reached a device in this round (reachedNoDevice),
 * mapped to its human-readable missing_facts text.
 */
export async function roundUnsentBatches(round: string): Promise<Map<number, { batch: number; dir: string; index: Record<string, unknown>; reason: string }>> {
  const reachedBatches = new Set((await roundReturns(round)).map((r) => r.batch));
  const out = new Map<number, { batch: number; dir: string; index: Record<string, unknown>; reason: string }>();
  for (const attempt of (await batchDirs(round, RETURNS_PREFIX)).reverse()) {
    if (reachedBatches.has(attempt.batch) || out.has(attempt.batch)) continue;
    const index = await readIndex(attempt.dir);
    if (!unsentOnly(index)) continue;
    const facts: string[] = [];
    for (const job of (index.jobs as unknown[]).filter(isRecord)) {
      if (!reachedNoDevice(job.outcome)) continue;
      const rows = Array.isArray(job.member_missing_facts) ? job.member_missing_facts : Array.isArray(job.missing_facts) ? job.missing_facts : [];
      for (const row of rows) {
        if (isRecord(row) && typeof row.fact === 'string' && row.fact.trim()) facts.push(row.fact.trim());
      }
    }
    out.set(attempt.batch, { batch: attempt.batch, dir: attempt.dir, index, reason: [...new Set(facts)].join('；') || '测试执行没有发到设备' });
  }
  return out;
}

/**
 * A row as its run ended. A pass is read again when the returns are kept, which only the version of the pack that checked the plan can do. Kept by another
 * (`unread`), a pass of a plan with blocks stands without a verdict, and that says nothing against it: up to 18 of the 24 plans of a batch had blocks, and
 * taken for failures they would go back to their writers. One whose log shows a failure, or that was given the reply of another command, is no pass.
 */
export function asItEnded(row: Record<string, unknown>, index: Record<string, unknown>): Record<string, unknown> {
  const unread = isRecord(index.pass_review) && Array.isArray(index.pass_review.unread) && index.pass_review.unread.length > 0;
  return unread && row.runner_verdict === 'pass' && row.missing_fact !== undefined && row.pass_review === undefined && row.misread === undefined ? { ...row, verdict: 'pass' } : row;
}

/** The rows of a round's returns by case, each with the directory of the batch it ran in. */
export function roundRows(returns: readonly BatchReturns[]): Map<string, { row: Record<string, unknown>; dir: string; index: Record<string, unknown> }> {
  const byCase = new Map<string, { row: Record<string, unknown>; dir: string; index: Record<string, unknown> }>();
  for (const batch of returns) {
    const ran = ranJob((batch.index.jobs as unknown[]).filter(isRecord))!;
    for (const row of (ran.rows as unknown[]).filter(isRecord)) byCase.set(String(row.item), { row: asItEnded(row, batch.index), dir: batch.dir, index: batch.index });
  }
  return byCase;
}

/**
 * The rows of the device round a returns directory belongs to, by case: the rows of that directory, and for the cases it does not hold those of the
 * other batches of the round beside it. Null when the directory holds no job that reached a device.
 */
export async function rowsOfRound(returnsDir: string): Promise<ReturnType<typeof roundRows> | null> {
  const index = await readIndex(returnsDir);
  if (!reached(index)) return null;
  const rows = roundRows(await roundReturns(dirname(returnsDir)));
  for (const [autoid, found] of roundRows([{ batch: 1, dir: returnsDir, index }])) rows.set(autoid, found);
  return rows;
}

/**
 * The latest device returns of a round directory that reached a device, of its first batch: an attempt counts when its index.json is there and a job of it has
 * rows. A round runs what has not passed yet, so its first batch may be any of the compile's.
 */
export async function latestReturns(round: string): Promise<{ dir: string; index: Record<string, unknown> } | null> {
  const [first] = await roundReturns(round);
  return first ? { dir: first.dir, index: first.index } : null;
}

const itemFile = (planDir: string, c: CaseView): string => join(planDir, 'items', `${c.run_index ?? c.plan.index}.json`);
/** The file of a case among the items of any plan run of the compile. Every run counts its own cases, and the state has the number of the run it is at alone: under that number another run has another case. */
export async function itemFileIn(planDir: string, c: CaseView): Promise<string> {
  for (const name of (await readdir(join(planDir, 'items')).catch(() => [] as string[])).sort()) { const file = join(planDir, 'items', name), item = await readJson(file); if (isRecord(item) && item.id === c.plan.item) return file; }
  return itemFile(planDir, c);
}

async function deterministicResidueChecks(input: {
  round: string;
  planDir: string;
  openRecord: Record<string, unknown> | null;
  done: { dir: string; index: Record<string, unknown> } | null;
  unsent: boolean;
  unsentFacts: Array<{ fact: string; next_action: string; residue?: true }>;
  allPassed: boolean;
}): Promise<{ booking: string; inventory: string; bed?: string; checks: ResidueCheck[] } | undefined> {
  const booking = typeof input.openRecord?.booking === 'string' && /^run_[0-9a-z]{16,32}$/.test(input.openRecord.booking) ? input.openRecord.booking : '';
  if (!booking) return undefined;
  const needResidue =
    // The Hub marks such a fact; the words are asked only of a Hub of before 2026-12-25, whose facts have no mark.
    (input.unsent && input.unsentFacts.some((f) => f.residue === true || /残留/.test(`${f.fact} ${f.next_action}`))) ||
    (input.done !== null && (!input.allPassed || (Array.isArray(input.done.index.jobs) && input.done.index.jobs.some((j) => isRecord(j) && (j.aborted !== undefined || (Array.isArray(j.rows) && j.rows.some((r) => isRecord(r) && Array.isArray(r.execution_refused) && r.execution_refused.length > 0)))))));
  if (!needResidue) return undefined;
  const profile = await readJson(join(input.planDir, 'sources', 'profile.json'));
  const contract = await readJson(join(input.planDir, 'sources', 'contract.json'));
  const prof = isRecord(profile) ? profile : null;
  const seats = prof && Array.isArray(prof.seats) ? prof.seats.filter((s): s is Record<string, unknown> => isRecord(s) && typeof s.device === 'string' && s.device !== '') : [];
  const cleanup = isRecord(contract) && isRecord(contract.cleanup) && Array.isArray(contract.cleanup.rules) ? contract.cleanup : null;
  if (!prof || !seats.length || !cleanup) return undefined;
  const objects = Array.isArray(cleanup.objects) ? cleanup.objects.filter((v): v is string => typeof v === 'string') : [];
  const targetSeat = seats.find((s) => typeof s.object === 'string' && objects.includes(s.object)) ?? seats[0]!;
  const device = String(targetSeat.device);
  const bed = typeof prof.bed === 'string' && prof.bed ? prof.bed : undefined;
  const inventory = typeof input.openRecord?.inventory === 'string' && input.openRecord.inventory ? input.openRecord.inventory : 'doc:doc:bed-topology';
  const checks: ResidueCheck[] = [];
  const seen = new Set<string>();
  for (const rule of cleanup.rules as unknown[]) {
    const probe = isRecord(rule) && isRecord(rule.probe) ? rule.probe : null;
    if (!probe || probe.read_only !== true || typeof probe.command !== 'string' || !probe.command.trim()) continue;
    const line = probe.command.trim();
    const key = `${device}\0${line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const out = join(input.round, READS_DIRECTORY, `cleanup-${readFileName(`${device}-${line}`)}`);
    if (!existsSync(out)) checks.push({ device, line, out });
  }
  return checks.length ? { booking, inventory, ...(bed ? { bed } : {}), checks } : undefined;
}

/**
 * The cases a launch names, in one form: a set of cases (one case, or the cases of a scope less the ones it leaves out), or the whole mind map less the
 * ones it leaves out. Two launches ask for the same cases when this text is the same; the order of a list, a case written twice and the words that go
 * with the list do not count.
 */
export function namedCases(named: { autoid?: unknown; scope?: unknown; exclude?: unknown }): string {
  const list = (value: unknown): string[] => [...new Set((Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []).map((one) => String(one).trim()).filter(Boolean))].sort();
  const without = list(named.exclude);
  const only = typeof named.autoid === 'string' && named.autoid.trim() ? [named.autoid.trim()] : isRecord(named.scope) && Array.isArray(named.scope.cases) ? list(named.scope.cases) : null;
  return JSON.stringify(only === null ? { all_but: without } : { only: only.filter((one) => !without.includes(one)) });
}

/**
 * `asks`: what this launch names (its scope file, its one case, the cases it leaves out). A caller that gives `asks` with none of the three names the
 * whole mind map, which is what pipeline.ts position does for a launch without them; a caller that leaves `asks` out is not compared.
 * `asked`: what the compile was opened for, as namedCases gave it, for a compile cut into scopes: the open record of a scope holds its slice of the cases and
 * says nothing of what the first launch named, which the first open kept for this (selection.asked of the first record). Without it the record's own is the one.
 * `cases`: the cases of such a compile, all scopes together; of any other compile they stand in the batches of its record.
 * `dir`: the folder of the scope the paths belong to, relative to the work folder ('' for the work folder itself, the folder of scope 1): the next delivery
 * is numbered among the deliveries of that folder.
 * `batch`: the batch that is asked about, where the round is at several: one goes to the devices while others are written.
 */
/** What a plan run says of the whole mind map: how many cases it has, those without a number of their own, and those that share one. A run of a version before 3.53.0 has not the first. */
export interface OfMap { cases?: number; unnumbered?: number; /** The author says of these that they are not automated. */ not_automated?: number; repeated?: { cases: number; autoids: string[] } }
export function ofMap(run: unknown): OfMap | undefined {
  const group = isRecord(run) && Array.isArray(run.groups) ? run.groups.find((one): one is Record<string, unknown> => isRecord(one) && one.kind === 'case-compile') : undefined, repeated = group?.repeated_numbers;
  const out = { ...(typeof group?.cases_in_map === 'number' ? { cases: group.cases_in_map } : {}), ...(typeof group?.unnumbered === 'number' ? { unnumbered: group.unnumbered } : {}), ...(typeof group?.not_automated === 'number' ? { not_automated: group.not_automated } : {}), ...(isRecord(repeated) && typeof repeated.cases === 'number' && Array.isArray(repeated.autoids) ? { repeated: { cases: repeated.cases, autoids: repeated.autoids.map(String) } } : {}) };
  return Object.keys(out).length ? out : undefined;
}
/** From the plan run that the compile is at. */
async function leftOutOfMap(first: string, state: unknown): Promise<Pick<Position, 'left_out_of_map'>> {
  const of = ofMap(await readJson(join(isRecord(state) && typeof state.plan_dir === 'string' ? state.plan_dir : first, 'run.json')));
  return of?.unnumbered || of?.repeated || of?.not_automated ? { left_out_of_map: of } : {};
}
/** Whether the run of this compile was downloaded. A download that began for the compile before this one, and ended after that was set aside, leaves the run of that one. */
async function downloaded(dir: string, record: unknown, which: 'recompose_run' | 'plan_run'): Promise<boolean> {
  const run = await readJson(join(dir, 'run.json')), has = isRecord(run) && typeof run.run === 'string' ? run.run : undefined, wanted = isRecord(record) && typeof record[which] === 'string' ? record[which] : undefined;
  return existsSync(join(dir, 'run.json')) && (has === undefined || wanted === undefined || has === wanted);
}
/** The specifications that a compile is bound to, as its open record has them. */
export const boundSpecifications = (record: unknown): string[] => (isRecord(record) && Array.isArray(record.spec) ? record.spec.map(String) : []);
/** Those that a launch names: none for "none", null where it names no file or where the file has no name that can be read. */
export async function namedSpecifications(spec: string | undefined): Promise<string[] | null> {
  if (spec === undefined) return null;
  if (spec === 'none') return [];
  const given = await readJson(spec), files = Array.isArray(given) ? given.filter(isRecord).flatMap(({ file }) => (typeof file === 'string' && /^\w+:file:/.test(file.trim()) ? [externalNamed(file.trim())] : [])) : [];
  return files.length ? files : null;
}
async function foundSpecifications(record: unknown): Promise<Pick<Position, 'specifications'>> {
  const specifications = resultOfBound(await readJson(join(SEARCH_DIRECTORY, SEARCH_FILE)), record);
  return specifications === null ? {} : { specifications };
}
export async function position(input: { state: string; open: string; recomposeDir: string; planDir: string; batch?: number; asks?: { scope?: string; autoid?: string; exclude?: string; spec?: string }; asked?: string; cases?: readonly string[]; dir?: string;
  /** The merge runs whose workbooks this launch has handed in again, or for the first time, and the Hub has not sent. */ handedIn?: readonly string[]; /** The merge runs that this launch has opened in the place of one that the Hub sends no more. */ openedAnew?: readonly string[]; /** The user goes on without what the Hub does not send. */ withoutUnsent?: boolean; now?: number }): Promise<Position> {
  const record = await readJson(input.open);
  // A scope file that the open tool would not take tells nothing, and what cannot be told is not taken for changed (decision 232).
  const scope = input.asks?.scope === undefined ? undefined : await readJson(input.asks.scope);
  const told = input.asks !== undefined && (input.asks.scope === undefined || isScopeFile(scope));
  // A compile of the whole mind map names no cases in its record. A launch that names every one of them by its number asks for the same compile.
  const has = input.cases ?? (isRecord(record) && Array.isArray(record.batches) ? record.batches.flatMap((batch) => (isRecord(batch) && Array.isArray(batch.cases) ? batch.cases.map(String) : [])) : []);
  const named = told ? namedCases({ autoid: input.asks!.autoid, scope, exclude: input.asks!.exclude }) : '';
  const other = told && isRecord(record) && named !== (input.asked ?? namedCases(record)) && (has.length === 0 || named !== namedCases({ scope: { cases: has } }));
  const bound = boundSpecifications(record), files = await namedSpecifications(input.asks?.spec);
  const otherFiles = isRecord(record) && files !== null && (files.length !== bound.length || files.some((one) => !bound.includes(one)));
  const raw = await readJson(input.state);
  const cpRaw = await readJson(join(dirname(input.state), CHECKPOINT_FILE));  const checkpoint = isRecord(cpRaw) && cpRaw.schema === 'compile-checkpoint@1' ? cpRaw : undefined;
  const base = {
    schema: 'compile-position@1' as const,
    scope_card: existsSync('scope.md'),
    opened: { exists: existsSync(input.open), record: isRecord(record) ? record : null, ...(other ? { other_cases: true as const } : {}), ...(otherFiles ? { other_specifications: true as const } : {}), ...(isRecord(record) && files === null && input.asks?.spec !== undefined ? { specifications_unread: true as const } : {}) },
    downloads: { recompose: await downloaded(input.recomposeDir, record, 'recompose_run'), plan: await downloaded(input.planDir, record, 'plan_run') },
    ...(await leftOutOfMap(input.planDir, raw)),
    ...(await foundSpecifications(record)),
    ...(checkpoint ? { checkpoint } : {}),
  };
  if (raw === null) return { ...base, state: null };
  if (!isRecord(raw) || raw.schema !== 'compile-pipeline@1' || !Array.isArray(raw.cases)) throw new Error(`--state ${input.state} 不是流水线的状态文件；用 pipeline.ts init 建一份`);
  const state = raw as unknown as StateView;
  const round = roundDirectory(state.plan_dir);
  const inPlay = state.cases.filter((c) => c.stage !== 'excluded');

  // The batches of this round: the ones its open record lists that still hold a case in play, under the numbers the compile cut them with
  // (a round can hold the third batch alone). A compile of one batch has batch 1 alone, kept in the directories without a batch suffix.
  const roundRecord = typeof state.open === 'string' && state.open !== '' ? await readJson(state.open) : null;
  const listed = isRecord(roundRecord) && Array.isArray(roundRecord.batches) ? roundRecord.batches.filter(isRecord) : [];
  const failedBefore = state.cases.filter((c) => c.stage === 'ready' && c.failed_in !== undefined);
  const left = new Set(state.cases.filter((c) => c.stage === 'excluded' || !inRun(c)).map((c) => c.autoid)), nothingLeft = !inPlay.some(inRun);
  const batched = isRecord(roundRecord) && inBatches(roundRecord);
  const batchNumbers = batched ? listed.filter((b) => Number.isInteger(b.batch) && Array.isArray(b.cases) && b.cases.some((id) => !left.has(String(id)))).map((b) => Number(b.batch)) : [1];

  const merges = await mergesOf(round, state.plan_run);
  // What was made ready from the plan of a case that has another one since, or is still getting it, does not go to the devices: the batch is merged anew, from the plans as they are then.
  for (const merge of merges) if (merge.inProgress && merge.started === undefined) {
    const here = batched ? casesOfRow(listed, merge.batch) : null, now = await Promise.all(state.cases.map(async (c) => here?.includes(c.autoid) === false || merge.without?.includes(c.autoid) || await isCurrent(c, merge.plans)));
    merge.inProgress = now.every(Boolean);
  }
  const everyRun: string[] = [];
  // The merge runs this compile delivers: those of its plan runs since it last went on under a newer pack (renew). The ones before were made and
  // checked by the generator of the pack before, and every case was merged and verified again after them.
  for (const row of [...(state.plan_history ?? []).slice(typeof state.renewed === 'number' ? state.renewed : 0), { run: state.plan_run, dir: state.plan_dir }]) {
    const found = row.run === state.plan_run ? merges : await mergesOf(roundDirectory(row.dir), row.run);
    // The export of the Hub has nothing of a workbook that it never made a job of: the delivery takes that from here (runsWithoutJob).
    const kept = await indexesOf(roundDirectory(row.dir));
    everyRun.push(...found.flatMap((merge) => (merge.run === null || neverHadJob(kept, merge.run) ? [] : [merge.run])));
  }

  const returned = await roundReturns(round);
  // No case in play is in this run any more (the last ones left, and the others passed before with their workbooks): the round is the batches that came back.
  if (!batchNumbers.length) batchNumbers.push(...(returned.length ? returned.map((r) => r.batch) : [1]));
  const attempts = await batchDirs(round, RETURNS_PREFIX);
  const underWay = state.whole !== undefined && state.whole.result === undefined ? state.whole : undefined, latestIndex = new Map(await Promise.all([...new Map(attempts.map((one) => [one.batch, one]))].map(async ([batch, one]) => [batch, { n: one.n, index: await readIndex(one.dir) }] as const)));
  /** What came back last of a batch, where that is a workbook of its merge run that was not sent. */
  const notSent = (merge: BatchMerge | undefined): { n: number; index: Record<string, unknown> } | undefined => { const last = merge?.run && !returned.some((r) => r.batch === merge.batch) ? latestIndex.get(merge.batch) : undefined; return last !== undefined && unsentOnly(last.index) && (typeof last.index.run !== 'string' || last.index.run === merge!.run) ? { n: last.n, index: last.index } : undefined; };
  const kept = (name: string): Record<string, unknown> => (isRecord(checkpoint) && isRecord(checkpoint[name]) ? checkpoint[name] : {}), stoppedUnsent = kept('stopped_unsent'), relaunchResubmits = kept('relaunch_resubmits'), unsentTries = kept('unsent_tries'), offered = kept('offered_unsent'), letGo = kept('let_go'), unanswered = kept('unanswered');
  /** The returns that a launch had begun to write when it was closed: the index is written last. */
  const begun = new Set((await Promise.all(attempts.map(async ({ dir }) => (await readJson(join(dir, 'index.json')) === null ? [dir] : [])))).flat());
  /** Whether the plans of a merge run have gone in again and nothing is here yet of what came of that: its job may be at work, or back. The directory of the returns is noted before they go in, and where the answer was lost it is noted too (`unanswered`). A launch that was closed while it wrote them leaves the directory behind, and so may the one after it. */
  const handInOpen = (merge: BatchMerge): boolean => {
    const own = attempts.filter((one) => one.batch === merge.batch), next = dirOfBatch(round, RETURNS_PREFIX, (own.at(-1)?.n ?? 0) + 1, merge.batch), tried = unsentTries[merge.run!], into = (dir: unknown): boolean => { const n = own.findIndex((one) => one.dir === dir); return dir === next || n >= 0 && own.slice(n).every((one) => begun.has(one.dir)); };
    return into(relaunchResubmits[merge.run!]) || into(unanswered[merge.run!]) || isRecord(tried) && into(tried.dir) && stoppedUnsent[merge.run!] !== tried.dir;
  };
  // What the user was told of when a launch stopped, and may go on without: these cases, or the run of all cases. The word holds for the launch that is given it, and for nothing that was not told.
  const casesOf = (batch: number): string[] => { const without = merges.find((one) => one.batch === batch)?.without ?? []; return state.cases.filter((c) => c.stage !== 'excluded' && inRun(c) && !without.includes(c.autoid) && (!batched || casesOfRow(listed, batch).includes(c.autoid))).map((c) => c.autoid); };
  const givenUp = (batch: number): boolean => { const own = casesOf(batch), names = Array.isArray(offered.cases) ? offered.cases : []; return input.withoutUnsent === true && (underWay ? offered.whole === true : own.length > 0 && own.every((id) => names.includes(id))); };
  // The Hub sends a workbook within a day of the opening of its merge run and not after that, however often it is handed in. One that waited longer for the test environment gets a new run, unless the user goes on without it.
  // So does one that the Hub refused at its last check and sends no more (keepUnsent), once in a launch: what refused it may be there still.
  const noMore = (merge: BatchMerge): boolean => notSent(merge)?.index.sent_no_more === true, inPlace = new Set(merges.filter((merge) => merge.run !== null && noMore(merge) && !handInOpen(merge) && !input.openedAnew?.includes(merge.run)).map((merge) => merge.batch));
  const old = new Set([...inPlace, ...merges.filter((merge) => merge.run !== null && merge.opened !== undefined && (input.now ?? Date.now()) - merge.opened > SENT_WITHIN_MS && !handInOpen(merge) && (notSent(merge) !== undefined || stoppedUnsent[merge.run] !== undefined && !latestIndex.has(merge.batch))).map((merge) => merge.batch)]);
  // A new run of it that is under way already goes on, whatever was said of the one before.
  for (const merge of merges) if (old.has(merge.batch) && letGo[merge.run!] === undefined && !(givenUp(merge.batch) && notSent(merge) !== undefined && !merge.inProgress)) { merge.run = null; merge.over = true; old.delete(merge.batch); delete merge.plans; delete merge.without; }
  // A batch that the Hub did not send, for which a launch has stopped or beside others that it did not send either, lets the others of its round go first (Decision 219). It is not back: until 2026-12-27 it counted for that, its cases left the compile without one run,
  // and the booking went with them, where all there was to do was to wait for another compile to leave the test environment. Each launch hands each of them in once more when the others have gone, and stops only then.
  const handedIn = new Set(input.handedIn ?? []), goesLast = new Map<number, { run: string; index: Record<string, unknown> }>();
  for (const merge of merges) {
    const last = notSent(merge), run = merge.run!;
    // What came of a hand-in is read before the round goes on to another batch.
    if (last !== undefined && batchNumbers.includes(merge.batch) && !handInOpen(merge) && (handedIn.has(run) || stoppedUnsent[run] !== undefined || relaunchResubmits[run] !== undefined || letGo[run] !== undefined)) goesLast.set(merge.batch, { run, index: last.index });
  }
  // The user goes on without some of them, where something is left to go on with. Their cases leave with the reason when the round is over.
  const others = returned.length > 0 || inPlay.some((c) => !inRun(c)), leaves = new Set(underWay === undefined && others ? [...goesLast].filter(([, one]) => letGo[one.run] !== undefined).map(([batch]) => batch) : []);
  const isBack = (batch: number) => leaves.has(batch) || returned.some((r) => r.batch === batch);
  // The batch the round is at: one whose workbook has gone out comes first, for a batch goes before those ahead of it where these are still written; then the first one whose device returns are not here yet, or
  // the last one when every batch has come back.
  const first = batchNumbers.filter((batch) => !isBack(batch) && !goesLast.has(batch));
  // One that is merged anew after a day has been waited for already, and lets the others go first as well.
  const waited = (batch: number): boolean => merges.some((merge) => merge.batch === batch && merge.over === true);
  const at = input.batch ?? first.find((batch) => wentOut(merges, batch)) ?? first.find((batch) => !waited(batch)) ?? first[0] ?? [...goesLast].find(([batch, one]) => !isBack(batch) && !handedIn.has(one.run))?.[0] ?? batchNumbers.find((batch) => !isBack(batch)) ?? batchNumbers.at(-1)!;
  const merge = merges.find((m) => m.batch === at) ?? { batch: at, run: null, latest: undefined, refused: null, inProgress: false };
  const { run, latest, refused, inProgress, started } = merge;
  const planDirs = await numbered(round, PLANS_PREFIX), latestPlanDir = planDirs.at(-1)?.dir, busy = state.cases.some(unfinished), settled = state.volume ? [] : settledBatches(state.cases, roundRecord), without = (batch: number | undefined) => settled.find((one) => one.batch === batch)?.without, unwritten = (batch: number): string[] => settled.find((one) => one.batch === batch)?.unwritten ?? [];
  // The next batch is made ready from the plans that were collected last. A batch that went to the devices while others were written was collected without theirs. Where a case has stopped or passed before, the
  // rest of the round is opened anew when the writing is over, and a batch made ready then would be left.
  const current = new Set((await Promise.all(state.cases.map(async (c) => (runsNow(c) && await isCurrent(c, latestPlanDir) ? [c.autoid] : [])))).flat());
  const collected = (batch: number): boolean => { const run = state.cases.filter((c) => runsNow(c) && casesOfRow(listed, batch).includes(c.autoid)); return latestPlanDir !== undefined && run.length > 0 && run.every((c) => current.has(c.autoid) && existsSync(join(latestPlanDir, `${c.plan.index}.json`))); };
  const anew = state.cases.some((c) => c.stage === 'stopped' || c.stage === 'ready' && c.passed_in === undefined && c.passed_before !== undefined);
  const ahead = run !== null && !isBack(at) ? batchNumbers.find((batch) => batch !== at && !isBack(batch) && !merges.some((one) => one.batch === batch) && collected(batch) && (busy ? without(batch) !== undefined && !unwritten(batch).length : !anew)) : undefined;
  // One that was stopped when its batch went out and has been taken up again since: the batch is back without it.
  const leftOver = busy ? 0 : state.cases.filter((c) => runsNow(c) && merges.some((merge) => merge.run !== null && merge.without?.includes(c.autoid))).length;
  const complete = (returned.length > 0 || leaves.size > 0) && batchNumbers.every(isBack), dirOf = (batch: number): string => attempts.filter((one) => one.batch === batch).at(-1)!.dir;
  // Where nothing is left to run and some had failed before the rest was opened anew, the round is over with their returns.
  const over = failedBefore.length > 0 && nothingLeft ? { batch: at, dir: failedBefore[0]!.failed_in!, index: await readIndex(failedBefore[0]!.failed_in!) as Record<string, unknown> } : null;
  const done = complete ? (returned.find((r) => r.batch === batchNumbers[0]) ?? returned[0] ?? { batch: batchNumbers[0]!, dir: dirOf(batchNumbers[0]!), index: goesLast.get(batchNumbers[0]!)!.index }) : over;
  const ownAttempts = attempts.filter((a) => a.batch === at);
  const jobsOf = (index: Record<string, unknown>): Array<Record<string, unknown>> => (index.jobs as unknown[]).filter(isRecord).filter((job) => reachedNoDevice(job.outcome));
  const factsOf = (index: Record<string, unknown>): Array<{ fact: string; next_action: string; residue?: true }> => jobsOf(index).flatMap((job) => (Array.isArray(job.member_missing_facts) ? job.member_missing_facts : Array.isArray(job.missing_facts) ? job.missing_facts : []).flatMap((row: unknown) => (isRecord(row) && typeof row.fact === 'string' ? [{ fact: row.fact, next_action: typeof row.next_action === 'string' ? row.next_action : '', ...(row.residue === true ? { residue: true as const } : {}) }] : [])));
  const jobOf = (index: Record<string, unknown>): string | undefined => jobsOf(index).flatMap((job) => (typeof job.job === 'string' ? [job.job] : [])).at(-1);
  // The latest attempt whose index is there says it, where it is one of the merge run that the batch has now.
  let refusedIndex: Record<string, unknown> | undefined, lastRead: string | undefined;
  if (!isBack(at)) for (const attempt of ownAttempts.slice().reverse()) {
    const index = await readIndex(attempt.dir);
    if (!isRecord(index) || index.schema !== 'device-returns@1' || !Array.isArray(index.jobs)) continue;
    const jobs = (index.jobs as unknown[]).filter(isRecord);
    lastRead = attempt.dir;
    if (jobs.some((job) => reachedNoDevice(job.outcome)) && ranJob(jobs) === undefined && !merge.over && (typeof index.run !== 'string' || run === null || index.run === run)) refusedIndex = index;
    break;
  }
  const unsent = refusedIndex !== undefined, unsentFacts = refusedIndex === undefined ? [] : factsOf(refusedIndex), unsentJob = refusedIndex === undefined ? undefined : jobOf(refusedIndex), occupied = refusedIndex !== undefined && Array.isArray(refusedIndex.jobs) && refusedIndex.jobs.some((job) => isRecord(job) && job.occupied === true);
  let passed = 0;
  const rows: ReturnRow[] = [], card = await readFile('scope.md', 'utf8').catch(() => '');
  const byCase = roundRows(returned), blamed = culprits([...byCase.values()].map((found) => found.row));
  // The cases of the workbook in which each plan of the whole run had passed before.
  const casesIn = new Map(await Promise.all([...new Set(Object.values(underWay?.apart ?? {}).map((one) => one.passed_in))].map(async (dir) => { const index = await readIndex(dir).catch(() => null); return [dir, reached(index) ? (ranJob((index.jobs as unknown[]).filter(isRecord))!.rows as unknown[]).length : 0] as const; })));
  const standing = (c: CaseView, dir: string): Pick<ReturnRow, 'whole'> => {
    if (underWay?.apart[c.k] === undefined) return {};
    const before = underWay.written.includes(c.k) ? 0 : casesIn.get(underWay.apart[c.k]!.passed_in)!;
    return { whole: { cases: [...byCase.values()].filter((found) => found.dir === dir).length, ...(before ? { before } : {}) } };
  };
  const rowOf = (c: CaseView, row: Record<string, unknown>, dir: string, of?: { plan_dir: string; item_file: string }): ReturnRow => ({
    k: c.k, autoid: c.autoid, title: c.title, index: c.plan.index, verdict: String(row.verdict ?? ''), failed: failedRow(row, blamed), unjudged: unjudged(row), ...(isUnproven(row) ? { unproven: true as const } : {}),
    output: typeof row.log === 'string' || (isRecord(row.sessions) && Object.values(row.sessions).some((file) => typeof file === 'string')),
    log: typeof row.log === 'string' ? row.log : null, returns: dir, item_file: itemFile(state.plan_dir, c), ...of, round_limit: c.again === undefined ? roundLimit(c) : Math.max(1, c.prior?.length ?? 0), prior: (c.prior ?? []).map((p) => ({ ...p })), ...standing(c, dir),
  });
  const earlier = (await Promise.all(failedBefore.map(async (c) => {
    const found = (await rowsOfRound(c.failed_in!))?.get(c.autoid), planDir = (state.plan_history ?? []).findLast((one) => roundDirectory(one.dir) === dirname(c.failed_in!))?.dir;
    return found ? [rowOf(c, found.row, found.dir, planDir === undefined ? undefined : { plan_dir: planDir, item_file: await itemFileIn(planDir, c) })] : [];
  }))).flat();
  const soFar = done ? [] : [...earlier, ...state.cases.flatMap((c) => { const found = c.stage === 'ready' ? byCase.get(c.autoid) : undefined; return found && found.row.verdict !== 'pass' ? [rowOf(c, found.row, found.dir)] : []; })];
  if (done) {
    const unsentCaseDir = new Map([...leaves].flatMap((batch) => state.cases.filter((c) => !batched || casesOfRow(listed, batch).includes(c.autoid)).map((c) => [c.autoid, dirOf(batch)] as const)));
    rows.push(...earlier);
    for (const c of state.cases.filter((row) => row.stage === 'ready' && row.passed_in === undefined && row.failed_in === undefined)) {
      const found = byCase.get(c.autoid);
      const row = found?.row;
      if (row?.verdict === 'pass') { passed++; continue; }
      if (!found || !row) {
        const unsentDir = unsentCaseDir.get(c.autoid);
        if (unsentDir !== undefined) {
          rows.push({ k: c.k, autoid: c.autoid, title: c.title, index: c.plan.index, verdict: 'not_dispatched', failed: false, unjudged: true, output: false, log: null, returns: unsentDir, item_file: itemFile(state.plan_dir, c), round_limit: roundLimit(c), prior: (c.prior ?? []).map((p) => ({ ...p })) });
          continue;
        }
        rows.push({ k: c.k, autoid: c.autoid, title: c.title, index: c.plan.index, verdict: 'missing', failed: true, unjudged: false, output: false, log: null, returns: done.dir, item_file: itemFile(state.plan_dir, c), round_limit: roundLimit(c), prior: (c.prior ?? []).map((p) => ({ ...p })) });
        continue;
      }
      rows.push(rowOf(c, row, found.dir));
    }
  }
  // More than one batch has passed, or is on the way to it, and all cases have not run in one workbook yet: that is due when each of them has passed (functions/whole-run.ts). A batch does not run as a whole before it.
  const again = state.whole !== undefined && unjudgedTogether(state.whole), due = (state.whole === undefined || again) && state.volume?.result !== 'failed' && new Set(state.cases.filter((c) => c.stage === 'ready').map((c) => c.part ?? c.batch ?? 1)).size > 1;
  // The cases that passed in an earlier run are delivered with this one only where their workbook has passed as a whole.
  const before = state.cases.filter((c) => c.stage === 'ready' && c.passed_in !== undefined), ranPassed = done !== null && rows.length === 0 && (due && !again && state.volume === undefined || before.every((c) => c.whole === true));
  // A round in which everything that ran has passed is not the last one while a case has its next round to come. Nor is it where the plan of one runs again as it is: a pass alone does not end that.
  const toCome = state.cases.filter((c) => c.next_round === true).length, runsAgain = state.cases.filter((c) => c.stage !== 'excluded' && c.again !== undefined).length, allPassed = ranPassed && !toCome && !runsAgain;
  const profile = await readJson(join(state.plan_dir, 'sources', 'profile.json')), limit = jobSeconds(profile);
  const cut = underWay !== undefined && done !== null && rows.length > 0 && (await Promise.all(returned.map(({ dir }) => endedAtLimit(dir, limit)))).includes(true);
  const everyJob = returned.flatMap((r) => (r.index.jobs as unknown[]).filter(isRecord));
  const residueChecks = await deterministicResidueChecks({ round, planDir: state.plan_dir, openRecord: isRecord(roundRecord) ? roundRecord : isRecord(record) ? record : null, done: done ? { dir: done.dir, index: { ...done.index, jobs: everyJob } } : null, unsent, unsentFacts, allPassed: ranPassed });
  const notesDir = join(round, NOTES_DIRECTORY);
  const have = (await readdir(notesDir).catch(() => [] as string[])).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).sort();
  // A batch of which no case is left in the run is not taken apart.
  const unjudgedFile = run === null && latest !== undefined && !nothingLeft ? join(latest.dir, UNJUDGED_FILE) : undefined;
  const gone = state.cases.filter((c) => rulingGone(c, card)), decided = state.cases.filter((c) => decidedSince(c, card)), since = await ruledSince(state, card), waits = [...state.cases.filter((c) => c.stage === 'excluded' && WAITS.has(c.stop_kind)), ...gone, ...decided];
  const count = (stage: string) => state.cases.filter((c) => c.stage === stage).length, out = state.cases.filter((c) => c.stage === 'excluded' && !c.next_round), unsettled = out.filter((c) => !leftForConflict(c.excluded) && !leftAsUnsupported(c.excluded) && !leftAsDefect(c.excluded) && c.excluded !== CLOSING.ruled_defect).length;
  const already = state.cases.filter((c) => c.stage === 'ready' && c.passed_in === undefined && c.passed_before !== undefined).length;
  const nothing = count('ready') || everyRun.length ? undefined : await Promise.all(out.map((c) => outWithCause(state, c)));
  return {
    ...base,
    state: {
      judge: 'model',
      recompose_run: state.recompose_run, plan_run: state.plan_run, plan_dir: state.plan_dir, open: state.open ?? '', round_dir: round,
      ...(isRecord(roundRecord) && typeof roundRecord.booking === 'string' ? { booking: roundRecord.booking } : {}), ...(isRecord(profile) && typeof profile.bed === 'string' && profile.bed ? { bed: profile.bed } : {}), ...(state.same_documents ? { same_documents: state.same_documents } : {}),
      limits: { device_rounds: MAX_ROUNDS, volumes: MAX_VOLUMES },
      width: typeof state.width === 'number' && state.width >= 1 ? Math.floor(state.width) : 1,
      volume: state.volume ? { ...state.volume } : null,
      whole: state.whole ? { n: state.whole.n, of: MAX_WHOLE_RUNS, ...(state.whole.result ? { result: state.whole.result } : {}), ...(underWay ? { under_way: true as const, books: wholeBooks(underWay), written: state.cases.filter((c) => underWay.written.includes(c.k)).map((c) => c.plan.item) } : {}), ...(cut ? { cut: true as const } : {}), ...(due ? { again: true as const, ...(state.recomposed_together === undefined ? {} : { gathered: true as const }) } : {}) } : due ? { n: 0, of: MAX_WHOLE_RUNS, due: true, ...(state.recomposed_together === undefined ? {} : { gathered: true as const }) } : null,
      job_seconds: limit,
      counts: { cases: state.cases.length, in_play: inPlay.length, ready: count('ready'), in_run: inPlay.filter((c) => c.passed_in === undefined).length, ...(already ? { passed_already: already } : {}), stopped: count('stopped'), excluded: count('excluded') - toCome, ...(toCome ? { next_round: toCome } : {}), unfinished: state.cases.filter(unfinished).length, ...(runsAgain ? { runs_again: runsAgain } : {}), ...(state.cases.some(handInCut) ? { asked_again: state.cases.filter(handInCut).length } : {}), ...(leftOver ? { left_over: leftOver } : {}), ...(unsettled ? { unsettled } : {}) },
      device_rounds: state.rounds ?? Math.max(0, ...state.cases.map((c) => c.device_rounds ?? 0)),
      stopped: state.cases.filter((c) => c.stage === 'stopped').map((c) => ({ k: c.k, autoid: c.autoid, reason: c.stopped ?? '' })),
      attribution_codes: ATTRIBUTION.map((code) => ({ code, label: labelOf('attribution', code) })),
      // Where nothing can be delivered, no report says why a case is out.
      ...(nothing === undefined ? { excluded: out.map(leftOut) } : { excluded: nothing.map((one) => one.out), undelivered: [`${countsSaid(0, nothing.map((one) => one.row))}。`, ...listLines(nothing.map((one) => one.row))] }),
      reviewed: inPlay.filter((c) => c.review?.length).map((c) => ({ autoid: c.autoid, notes: c.review! })),
      plans: { dir: join(round, `${PLANS_PREFIX}${(planDirs.at(-1)?.n ?? 0) + 1}`), ...(latestPlanDir ? { latest: latestPlanDir } : {}) },
      merge: { dir: inProgress ? latest!.dir : dirOfBatch(round, MERGE_PREFIX, (latest?.n ?? 0) + 1, at), run, refused, ...(inProgress ? { in_progress: true, ...(started ? { started } : {}), ...(merge.plans === undefined ? {} : { plans: merge.plans }) } : run !== null && merge.plans !== undefined ? { plans: merge.plans } : {}), ...(batched ? { batch: at } : {}), ...(merge.over && inPlace.has(at) ? { in_place: true as const } : {}), cases: state.cases.filter((c) => runsNow(c) && !(run !== null || started !== undefined ? merge.without : without(at))?.includes(c.autoid) && (!batched || casesOfRow(listed, at).includes(c.autoid))).length, ...(busy && input.batch !== undefined && without(at) !== undefined ? { can_go: true as const } : {}), ...(without(at)?.length ? { without: without(at)!, ...(unwritten(at).length ? { unwritten: unwritten(at) } : {}) } : {}), ...(ahead !== undefined && latestPlanDir !== undefined ? { ahead: { dir: dirOfBatch(round, MERGE_PREFIX, 1, ahead), batch: ahead, ...(without(ahead)?.length ? { without: without(ahead)! } : {}) } } : {}) },
      merge_runs: everyRun,
      ...(unjudgedFile !== undefined && existsSync(unjudgedFile) ? { unjudged: unjudgedFile } : {}), ...(waits.length ? { waiting: waits.map((c) => ({ k: c.k, autoid: c.autoid, reason: gone.includes(c) ? '用户不再认定是设备的缺陷' : decided.includes(c) ? '用户已经写了决定' : c.excluded ?? '', ...(gone.includes(c) || decided.includes(c) ? { decided: true as const } : {}) })) } : {}), ...(since.length ? { ruled_since: since.map((c) => c.k) } : {}),
      delivery: { dir: join(input.dir ?? '', `${DELIVERY_PREFIX}${((await numbered(input.dir || '.', DELIVERY_PREFIX)).at(-1)?.n ?? 0) + 1}`) },
      returns: { dir: dirOfBatch(round, RETURNS_PREFIX, (ownAttempts.at(-1)?.n ?? 0) + 1, at), done: done?.dir ?? null, ...(input.batch !== undefined && isBack(input.batch) ? { back: true as const } : {}), ...(soFar.length ? { so_far: soFar } : {}), ...(batched ? { batches: { all: batchNumbers.length, back: batchNumbers.filter(isBack).length } } : {}), ...(unsent ? { unsent: true, last: lastRead! } : {}), ...(occupied ? { occupied: true as const } : {}), ...(unsentFacts.length ? { unsent_facts: unsentFacts } : {}), ...(unsentJob === undefined ? {} : { unsent_job: unsentJob }), ...([...goesLast.keys()].some((batch) => !leaves.has(batch)) ? { not_sent: [...goesLast].filter(([batch]) => !leaves.has(batch)).map(([batch, one]) => ({ batch, run: one.run, cases: casesOf(batch), facts: factsOf(one.index) })) } : {}), ...(unsent || Object.keys(offered).length ? { cases: casesOf(at) } : {}), ...(unsent ? { ...(others || underWay !== undefined ? { can_leave: true as const, ...(givenUp(at) ? { told: true as const } : {}) } : {}), ...(old.has(at) ? { old: true as const } : {}), ...(!old.has(at) && noMore(merge) ? { no_more: true as const } : {}), ...(ownAttempts.length > 0 && latestIndex.get(at)?.index === null && handInOpen(merge) ? { cut: true as const } : {}) } : {}), passed, ...(before.length ? { passed_before: before.length } : {}), all_passed: allPassed, rows },
      ...(residueChecks ? { residue_checks: residueChecks } : {}),
      notes: { dir: notesDir, have },
    },
  };
}
