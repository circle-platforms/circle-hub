import { shortReference, withoutDefaults } from '../functions/plan-defaults.ts';
import { IN_FORCE, settleNoteParts, type NoteSources } from '../functions/note-parts.ts';
import { NOTE_MAX, quotesSpecification } from '../functions/generated/skills/failure-attribution/attribution/core.ts';
import { commandsDescribedAt, specificationsOf } from '../functions/specification.ts';
import { spawn } from 'node:child_process';
import { appendFile, copyFile, mkdir, readFile, readdir, writeFile, rename, rm, lstat } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { basename, dirname, isAbsolute, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ExitFailure, SYSEXITS, clientErrorExitCode, type SysExitCode } from '../functions/sysexits.ts';
import { CallFailure, englishCallError, englishFact, inEnglish, isRecord, localMinute, parseCliOptions } from '../functions/text.ts';
import { answerLine, answerPart } from '../functions/answer.ts';
import { answerStatuses, saysInEnglish, uncheckedWhole, WORKBOOK_CHECK } from '../functions/answer-statuses.ts';
import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { filesOnHosts, HOSTS_LEFT_FILE, leftOnHost, leftToTell, PROCESS_LINE, type HostFile, type LeftProcess } from '../functions/host-left.ts';
import { hostShellOf, jobSeconds, type RuntimeProfile } from '../functions/profile.ts';
import type { RuntimeContract } from '../functions/runtime-contract.ts';
import { readDevice } from './device-read.ts';
import { buildFidelityBriefs } from '../functions/fidelity-brief.ts';
import { adviceHeads, adviceIn, stepPlaces } from '../functions/fidelity.ts';
import { applyFidelityBriefs } from '../functions/fidelity-apply.ts';
import { planDataOf } from '../functions/subject.ts';
import { ATTRIBUTION, isAttribution, isVerdict, labelOf as vocabLabel, type Attribution } from '../functions/generated/vocabulary.ts';
import { checkCommandTree } from '../functions/command-tree-steps.ts';
import { refreshLateDir } from '../functions/refresh-late.ts';
import { batchOfCase, batchRunsPath, casesOfBatch, cutAs, readBatchRuns, readOpeningBatchRuns, withParts, writeBatchRuns, type BatchRow, type BatchRuns } from '../functions/batch-runs.ts';
import { openBatchRunsToFile, openForAllCasesOf } from '../functions/open-batch.ts';
import { carryPlansRun } from '../functions/carry-plans.ts';
import { readTreeTexts, underTree, type TreeTexts } from '../functions/carry-knowledge.ts';
import { hostShells, withHostWidth, type IsShell } from '../functions/host-width.ts';
import { workOf, passesOfFailedPlans } from '../functions/same-plan.ts';
import { newestVerdicts, planIn, returnsDigest } from '../functions/device-runs.ts';
import { otherRulesThan } from '../functions/executor-rules.ts';
import { absentNote, toldOfThem, withinRoom } from '../functions/output-trial.ts';
import { checksOfRun, isPlanIr, resolvePlanWithRunDir } from '../functions/plan-ir.ts';
import { gather, isAmong, isPlan, ownFile, planDigest, planText, spread, wholeBytes } from '../functions/plan-files.ts';
import { extractPriorDeviceRejections, parsePriorPlanSnapshot, rejectedAdaptations, type PriorDeviceRejection } from '../functions/rework-history.ts';
import { asWritten, lastManaged, type RefusedPass } from '../functions/last-round.ts';
import { authoredWords, endsForConflict, planOriginal, reworkConflicts } from '../functions/rework-conflicts.ts';
import { canonicalPath, commandPath, policyOf } from '../functions/authoring-brief.ts';
import { readBriefCommands, readKnowledge } from './authoring-brief.ts';
import { taskOptions, writeTaskBrief } from './task-brief.ts';
import { frozenConfig, loadRunObjects, refusedInPlans, runCheckPlan, type RefusedFact } from './check-plan.ts';
import { formatUnmatchedClaim, scopeWithoutCall, unmatchedClaimDetail, type UnmatchedClaimDetail } from '../functions/managed-sessions.ts';
import { readLateFile, recompositionRecordOf, overlayOf } from '../functions/late.ts';
import { recordSha256 } from '../functions/recomposition.ts';
import { DOCUMENT_SLOTS, documentsRead, sameDocuments } from '../functions/bed-documents.ts';
import { resolveCwdRoots, resolveInsideCwd } from './workspace-path.ts';
import { failureOf, kindLine, ofKind, type Failure } from '../functions/failure.ts';
import { unreadOf } from '../functions/install-readiness.ts';
import { envelopeOf } from '../functions/envelope.ts';
import { DEFAULT_DOCS, givenBookingOf, hostsUnread, hubTools, NotReady, openCompileToFile, openedBooking, OpenWait, parseSpecBindings, refusalWords, releaseBooking, newerDocumentsOf, roundBookingOf, startRunKeyed, type CallTool, type GivenBooking, type NewerDocument, type Settled } from './open-compile.ts';
import { agentsAtOnce } from '../functions/agents-at-once.ts';
import { CHECKPOINT_FILE, bookingLines, bookingsToSettle, carryOut, decide, holdAll, inventoryOrDefault, isReleased, recordReleased, releasedBookings, unionReleased, withPrevious, type BookingRole, type SettledBooking } from '../functions/booking.ts';
import { downloadRunToDir } from './download-run.ts';
import { createFile, replaceFile } from '../functions/whole-file.ts';
import { hasOutput, lastWholeRun, planWhole, unjudgedTogether, wholeBooks, type NotWhole, type PassedCase, type WholePlan, type WholeRun } from '../functions/whole-run.ts';
import { collapseJsonText, expandValue } from '../functions/length-literals.ts';
import { authorWords, chooseSiblings, neededShapes, ownCommands, planCheckedLines, planCommandLines, provedPlan, siblingNote, type SiblingPlan } from '../functions/sibling-reference.ts';
import { pythonOf } from '../functions/host-facts.ts';
import { ANSWER_PARTS, answerFiles, goesOnAfter, packageLine, packageLines, partFile } from '../functions/package-names.ts';
import { deviceReadNote, HOST_LINE, HOST_PACKAGES_LINE, HOST_READS_DIRECTORY, hostReadNote, readableLines, readFileName, READ_LINES_PER_CASE, READS_DIRECTORY, whyFile } from '../functions/device-read-lines.ts';
import { HISTORY_DIRECTORY } from '../functions/device-history.ts';
import { confirmedUnsupported, markedUnsupported, shownUnsupported } from '../functions/unsupported.ts';
import { recordedSessionSyntaxRejected } from '../functions/session-rejections.ts';
import { deviceDefectRulings } from '../functions/scope.ts';
import { promptAlone } from '../functions/terminal-line.ts';
import { ownWordsOf, planIdsIn } from '../functions/own-words.ts';
import { AttributionCallError, CLOSING, culprits, deviceOutputs, failed as failedRow, leftAsDefect, leftAsUnsupported, leftForConflict, leftUnsolved, lockedStatements, MAX_ROUNDS, MAX_VOLUMES, VOLUMES_CLOSING, VOLUMES_WRITTEN_AGAIN, hadNoTurn, neverSent, parseRunJobs, parseSuccessors, ranJob, readNotesForModel, isUnproven, unjudged, type CaseNote } from '../functions/delivery.ts';
import { auditOpen, STOPS, stopWords, WAITS, type NotAgain, type StopKind } from '../functions/stop-words.ts';
import { lackingCause, plainSentence } from '../functions/root-cause.ts';
import { repliesOfOthers, runnerSaid } from '../functions/runner-said.ts';
import { analysisNow, countOf, DEFECT_FAILURES, laidElsewhere, failedAgain, nextOf, noteIn, countedNow, type Count, type DeviceDefect } from '../functions/device-defect.ts';
import { passedLast, passedReturns, ranLast, runsOf, type Run } from '../functions/plan-runs.ts';
import { leftOpen, openFor, witnessesOf } from '../functions/open-settings.ts';
import { runsShown } from '../functions/analyst-task.ts';
import { pathOfExternal, SEARCH_DIRECTORY, titleOf } from '../functions/specification-search.ts';
import { beginLaunch, launchOf, ownLaunch } from '../functions/launch.ts';
import { keepPrevious, moveAside, openedAt, previousCompiles, runsOfCompile, type PreviousCompile } from '../functions/previous-compiles.ts';
import { faultNote, faultSaid, keepFault, PLAN_FAULT_DIRECTORY, PLAN_FAULT_READER, PLAN_FAULT_SCHEMA, type PlanFault } from '../functions/plan-fault.ts';
import { ANALYSIS_DIRECTORY, batchesOut, batchesToSend, BOOKING_PREFIX, boundSpecifications, COMPILE_DIRECTORIES, decidedOn, decidedSince, decisionsOn, handInCut, itemFileIn, howFar, inRun, judgedPlanRun, lastCollection, latestReturns, mergedBatches, mergesNotRun, namesOf, NOTES_DIRECTORY, PLANS_PREFIX, plansWaiting, position, ROUND_PREFIXES, roundDirectories, roundDirectory, roundLimit, roundUnsentBatches, rowsOfRound, rulingGone, sentWorkbooks, SET_ASIDE_PREFIX, usedRounds, WHOLE_PLANS_DIRECTORY, wholeMerges, type HowFar } from '../functions/round-position.ts';
import { SCOPES, FINAL_DELIVERY, INDEX, activeScope, finishScope, readSchedule, scopePaths, scopeSummary, subjectOf, type Schedule } from '../functions/compile-schedule.ts';
import { GENERATOR } from '../functions/generate.ts';
import { getRetrying, readSubmittedFileBytes, type RetryControl } from '../functions/hub-retry.ts';
import { RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';

export type Stage = 'queued' | 'recomposing' | 'accepted' | 'writing' | 'auditing' | 'ready' | 'stopped' | 'excluded';
/** What a case has with its plan: the returns that it was held against, the decisions of the user that its writer was told, and its runs that came to no conclusion. */
const OF_PLAN = ['heard', 'told', 'unsettled_rounds', 'audit_rewrite', 'write_again'] as const;
export interface CaseState {
  k: string; autoid: string; title: string;
  recompose: { index: string; item: string }; plan: { index: string; item: string };
  stage: Stage; attempts: { recompose: number; write: number };
  /** How many subagents have been sent for the case: the number of the newest one. */
  sent?: number;
  stopped?: string; stop_kind?: StopKind; review?: string[];
  /** The notice about using the previous plan, valid until it is reconsidered. */
  previous_plan_notice?: string;
  /** The check that an expected result of the case needs and the executor did not have, by its kind in the form of a plan (checksOfRun). The case is out for it (STOPS.check_lacking) until a run is opened whose executor has it (renew). */
  lacks?: string;
  device_passed?: boolean;
  /** The plan was taken along by a renewal, and no writer has had it since. */
  taken_along?: true;
  /** The batch the case is in, for a compile of more than one batch: from the second batch on its recomposition goes to the batch's own runs (functions/batch-runs.ts). */
  batch?: number;
  /** The number of the part its batch was taken apart into (takeApart). A part is merged, run and delivered as a workbook of its own in every run that follows. */
  part?: number;
  record_accepted?: boolean;
  /** The checked bytes of a recomposer that has ended, kept until the records of its batch are handed in together (`next --defer yes`, then one `next` without it). */
  deferred_record?: { sha256: string; local?: string; /** It was handed in before, and what the Hub said of it is not known. */ again?: true };
  /** The Hub has accepted the record of the case and was not to be reached when the brief of its writer was asked for: what the tool said. The case keeps its place, and the next command asks again. */
  hub_away?: string;
  /** The Hub took the record of the case and gave no judgement of it: the same record goes in once more. */
  record_asked?: true;
  /** The checked bytes and response files of the particular hand-in that may have reached the Hub. */
  hand_in?: { run: string; directory: string; sha256: string; answers_before: string[]; later_hand_in?: boolean; late_checked?: boolean; again?: true };
  decision?: string;
  /** How often a text that the plan expects to be absent has stood in the answers other cases got (output-trial.ts): the auditor of the plan is told so beside its brief, whose digest does not know it. */
  absent_seen?: string[];
  /** Which addresses the plan puts on the other side of a network of the author, as its self-check says. The auditor of the plan reads it in its task. */
  turned_networks?: string[];
  /** Which blocks of the plan the executor reads again until their texts are there, as its self-check says. The auditor of the plan reads it in its task. */
  read_again?: string[];
  run_index?: string;
  /** What the next subagent of the case is told beside its task. What a recomposer is told stays until the Hub has its record, and what a writer is told until one has left something new: one that left nothing has made no use of it. */
  carry?: string;
  /** How the last writer ended where it left nothing new: the next one is told so, before `carry`. */
  left_nothing?: string;
  /** What it said of the obstacle, where it handed back that it was blocked. The report gives it for the cause where the case ends so (stopCause). */
  writer_said?: string;
  /**
   * Set while the accepted recomposition of the case is handed in again to a new run of its pack (renew). Once the Hub has accepted it there the case goes on where
   * it was: `plan` is the finished plan ('ready') or the one its writer had handed in, which is checked and audited as it is; `carry` is the note for its writer.
   * `finished` is the plan that stands in `ready` beside one that was handed in (finished).
   * `taken` says that the record is the one taken along and not one made since. `waits` is the closing of a case that waits for a ruling, or for a check of the executor: its record goes along, so
   * that what it waits for finds it in the run the compile is at, and the case stays out.
   */
  after_record?: { taken?: true; plan?: 'ready' | 'handed_in'; finished?: NonNullable<CaseState['finished']>; passed?: true; carry?: string; unanswered?: string; waits?: string };
  device_rounds?: number;
  /** Runs in which the runner sent the device nothing of the case. They are not device rounds. */
  unsent_rounds?: number;
  /** Runs whose failed checks were all given the reply of an earlier host command. They are not device rounds. */
  misread_rounds?: number;
  /** Runs of the plan the case has now that came to no verdict, one after the other. 0 where they lie before its rounds began anew, or were runs for delivery: that plan has run all the same. */
  unsettled_rounds?: number;
  /**
   * One entry a device round: its plans, its returns, the failure note kept for it and the cause that note registered. `settled`: the plan of that run does not run again as it is, although an analysis lays the failure on the device. Its runs were
   * counted and show no defect, or passed plans of its kind set a switch that it lacks.
   */
  prior?: Array<{ plans: string; returns: string; notes?: string; attribution?: Attribution; misread?: true; settled?: true }>;
  prior_rejections?: PriorDeviceRejection[];
  /** The user's words, as scope.md has them, by which the failure of the case is a defect of the device (stage 'excluded', CLOSING.ruled_defect). */
  defect_ruled?: string[];
  /** What its runs showed of the device, for a case that is out for that (stage 'excluded', CLOSING.device_defect; functions/device-defect.ts). */
  device_defect?: DeviceDefect;
  /**
   * Its plan runs again as it is, without a writer and without using up a round: a run of it failed, and the analysis laid that on the device (functions/device-defect.ts). A pass alone does not end it. `closed`: the case was out before a renewal took
   * it in for that, with these words, and stays so where the plan cannot run (`sent_back`: what kept it from that). `spent`: its rounds were used up then. No writer gets it, and it leaves with these words.
   */
  again?: { closed?: { why: string; defect?: DeviceDefect; gave_up?: string }; spent?: string; sent_back?: StopKind };
  /** Why the plan of a case that was closed before did not run again, for the report. */
  not_again?: NotAgain;
  /** The user's decisions on the case, as scope.md had them when its last recomposer or writer was sent: its task has them. */
  told?: string[];
  gave_up?: string;
  /**
   * The returns of the run in which the case passed with the plan it has, for a case that is not in the run the compile is at: a round runs what has not passed
   * yet. `whole`: the workbook of that run passed with exactly the cases its batch still has, and is delivered as it is.
   */
  passed_in?: string; whole?: true;
  /** The returns of the run in which the plan passed before the compile went on under a newer pack or newer manuals, for as long as no writer has had it. It does not run in this round: the run for delivery verifies it. */
  passed_before?: string;
  /** The returns of the run in which the case failed in this round, before the rest of the round was opened anew (reopen). It does not run again in the round, and goes back to its writer with the others at its end. */
  failed_in?: string;
  /** Delivery runs in which a plan that had passed before did not. After the first the case runs once more, with the workbook it is in; the second leaves it out. */
  volume_fails?: number;
  excluded?: string;
  action?: Action;
  pending?: string;
  ready_sha256?: string;
  /** The digest of the plan as the writer now at work found it (planDigest, of the plan with the texts of the files beside it); empty when there was none. */
  draft_sha256?: string;
  /** The digest of the plan that ran on the device last, as it was given back for the rework; absent where the file is a later draft. */
  ran_sha256?: string;
  /** The digest of a plan that had passed on the device, as the writer it went to found it. `device_passed` ends there, for a writer is to change the plan; a file that still is this one has passed. */
  passed_sha256?: string;
  audits?: number;
  /** The blind audit of the case is due and no subagent has been given it yet (stage 'auditing'): fill gives it a place after the cases that wait for a recomposition or for a writer. */
  audit_waits?: boolean;
  /** The round (the number of earlier device runs) in which an audit sent the plan back and it was rewritten once. */
  audit_rewrite?: number;
  /** What the first auditor of the plan found, while a second one judges it. */
  first_findings?: string;
  /** The files of its draft that were a tool of the pack before, until its next writer is told. */
  old_tools?: string[];
  /** What the last audit that sent the plan back found, for people. */
  audit_refusal?: string;
  /** The same for a writer, as long as the plan file is the one that audit was about: handed in unchanged, it is not audited again. */
  audit_note?: string;
  /** What an audit found against the plan that the case has, for people: the plan went to the devices with that, for the case had no round left to put it right (goesWithAdvice). It goes with the plan and not with the case. */
  audit_advice?: string;
  /**
   * The plan with which the case had passed before an audit found something in it, kept with that judgment (passedFile): its name in a note for people, the returns of a run that it passed in, and how many runs the case had behind it then. It is
   * the plan of the case again where nothing better comes of it (backToPassed). `waited`: the later plan has waited once for a judgement or a call, and was taken up in a later run (takeUp).
   */
  had_passed?: { name: string; in?: string; since: number; told?: string[]; waited?: true };
  /** Why no plan that was written for what an audit found took the place of the one that had passed, for people. It stands with audit_advice. */
  went_back?: string;
  /** Which plan is kept with what its last audit found in it (advisedFile), as a note for people names it. The checks took it, and no plan of the case has gone to the devices since. */
  advised?: string;
  /** The plan file holds the plan that the Hub judged wrong at the merge: handed in unchanged, it is not given to the Hub again. */
  hub_refused?: true;
  /** What an audit found before the compile went on under another pack (renew), in the words for a writer. A writer is told it as that, until one has left another plan or an audit of this pack has judged the plan. */
  audit_before?: string;
  /**
   * The run in which a plan of the case passed that an audit sent back later, and what it found: every later writer reads of that run, and why its plan was given up. `again`: nobody has changed that plan since, and the audit
   * of a newer pack judges it anew (renew).
   */
  refused_pass?: RefusedPass & { again?: true };
  /** The returns of the runs in which it passed with a plan that does not count: somebody closed the case against its pass and took that plan out of its folder. No model is told of these runs (compileRuns of functions/device-runs.ts). */
  passes_off?: string[];
  /** Rounds in which an audit sent the plan back twice, so that the case did not run. They use up its rounds as its device rounds do. */
  audit_rounds?: number;
  /** The case is left out (stage 'excluded') of the round the compile is at and not of the compile: the next round has it written again. */
  next_round?: true;
  /** The case was given out again after a call that brought no answer, and none has brought one since. */
  taken_up?: true;
  /** No round of the others is to come that the case could go along with, nor their first delivery run: it waits until they are delivered. */
  waits_to_end?: true;
  /** Rounds in which no writer left a new plan that the checks take, those of the Hub at the merge included, so that the case did not run. They use up its rounds too. */
  unwritten_rounds?: number;
  /** The round, as the number of rounds before it, in which the case went to one more writer because the one before had left no plan the checks take. */
  write_again?: number;
  /** The returns that were there when its writer was sent, by their digest. */
  returns_sent?: string;
  /** The returns that its plan was held against last, by their digest (returnsDigest): by the check of the plan when it was handed in, or by the look at the finished plans that wait for the devices (hear). */
  heard?: string;
  /** Of which commands the case has been told that the devices refused them each time (functions/refused-each-time.ts), by their places in the command tree. It is told of each once: a plan that is handed in with one of them all the same is the decision of its writer. */
  told_refused?: string[];
  /** Such commands that the devices had refused each time while its plan was not there to be asked about, or was with a writer when another version was opened: it is told of them once, also where a run has passed with one since. */
  owed_refused?: string[];
  /**
   * Set while the case is at a writer for that (hear). Its finished plan stands in `ready`, and goes to the devices as it was where no writer leaves another one that does (asItWas). `was`: what the state says of that plan and would say of the next one;
   * `draft`: its digest as the first of these writers found it (draft_sha256). `places`: of which commands this writer was told.
   */
  finished?: { was: Pick<CaseState, typeof OF_PLAN[number]>; draft?: string; places?: string[]; /** The new plan has waited for its audit once, and both were taken up in a later run (takeUp), or taken along to one (renew): where the audit brings no answer there either, the finished one goes out. */ waited?: true; /** It was taken along, and has not been audited under the question of this run, for it went to a writer for what earlier outputs say against it or stands beside a new plan: it goes through the checks and its audit where nothing comes of that. */ anew?: true };
  /** The plan that was taken along went to a writer for what earlier outputs say against it, and no writer changed it. It is not asked about again in this run. */
  outputs_told?: true;
  /** The last collection of plans of the round when the case went to a writer for that (CaseView). */
  uncollected?: number;
}
export interface PipelineState {
  schema: 'compile-pipeline@1';
  /** How many subagents work at once: Circle's number when the state was last read (agentsAtOnce). */
  width: number;
  /** A former compile-local width, retained in older state files as historical data. */
  width_given?: number;
  model: string;
  recompose_run: string; plan_run: string; recompose_dir: string; plan_dir: string; records_dir: string;
  cases: CaseState[];
  open?: string;
  judge?: 'model';
  /** Who judged the plans of this compile under an earlier version. It stands here until the user has been told that the model audits them now. */
  judge_was?: 'Plumb' | 'Jev';
  plan_history?: Array<{ run: string; dir: string }>;
  /** The recomposition runs before the one the compile is at: the manuals or the recomposition pack were published again and the records were taken along (renew). */
  recompose_history?: Array<{ run: string; dir: string; records: string }>;
  /** How many of the plan runs in plan_history were opened under an earlier version of the pack (renew): what they merged is not this compile's to deliver. */
  renewed?: number;
  volume?: { n: number; result?: 'passed' | 'failed' };
  /** The run of all cases in one workbook, once each of them has passed (openWhole). While it is under way each delivery run is one of it. */
  whole?: WholeRun & { used?: Record<string, Partial<Record<(typeof COUNTED)[number], number>>> };
  /** One that has passed or was given up, while cases that had waited are at work again (takeUp), and the cases with their plans at that time (readyPlans). */
  whole_before?: { run: NonNullable<PipelineState['whole']>; of: string };
  /** The merge runs of whole runs that were given up (leaveWhole), also of those before a renewal: what failed in them is not held against the workbooks that had passed before. */
  whole_aside?: string[];
  /** The recomposition run that has the records of every batch, and its record at the Hub: opened for the whole run (recomposeTogether). From then on no batch has a recomposition run of its own. `before`: the records of the runs it took the place of. */
  recomposed_together?: { run: string; record: string; before: string[] };
  /** That run, once the Hub has taken the records of all cases and given no judgement of some: they are handed in once more, after a while (recomposeTogether). */
  together_asked?: string;
  /** Revisions of the documents of the devices that say what those of the round say (renew, functions/bed-documents.ts): a start that finds one of them has nothing to take up. */
  same_documents?: string[];
  /** Rounds that came back from the devices with a verdict, under the version of the pack the compile is at. Absent in a state of 3.38: the rounds of its cases say it there. */
  rounds?: number;
  device_reads?: { booking: string; inventory: string; device: string; bed?: string; lines: Record<string, string>; asked: Record<string, number>; tries?: Record<string, number> };
  /** hosts: every host a plan can use. A state of 3.42 has three of them here and all of them in packages. */
  host_reads?: { booking: string; inventory: string; bed?: string; hosts: string[]; packages?: string[]; files: Record<string, string>; asked: Record<string, number>; tries?: Record<string, number> };
}
/** `autoid` and `title`: the case the task is for, as the mind map has it; a display names the subagent and the case by them. `lacks`, of a writer: the kinds of checks that a plan can name and the executor of the run does not have, where there are any. `finished`: the case has a finished plan, which goes to the devices where this task brings nothing. */
/** sent: which of the subagents of its case it is. Two writers of one case have one label. */
export interface Action { label: string; sent?: number; subagent_type: string; description: string; autoid?: string; title?: string; lacks?: string[]; finished?: true }
export interface Step {
  actions: Action[]; running: string[]; ready: string[]; stopped: Array<{ label: string; reason: string }>; queued: number; all_done: boolean; message: string; came?: Came[];
  /** By stage, the cases that will still be handed a task of that stage: those not there yet. The tasks in `actions` and those at work are not counted. */
  pending: { recompose: number; write: number; audit: number };
  /** How far the round is: the cases that run in it, those of them whose recomposition is over, and those whose plan is finished. */
  progress: { of: number; recomposed: number; written: number };
  /** A checked draft kept for a writer that is dispatched again: the label of the assignment and the copy's path. */
  waiting?: Array<{ label: string; reason: string }>;
  /** Set by a renewal that had nothing to open: the compile goes on as it stands. */
  kept?: true;
  /** The documents that are registered now say something else than those of the round (renew with `compare`). `unread`: some of them could not be read, and the next launch compares again. */
  differs?: true; unread?: true;
  /** How many cases have a record that waits for its hand-in, or a plan or a note that waits behind their record. None needs a subagent for that: the next `resume` goes on with them. */
  to_check?: number;
  /** Records taken along to a new recomposition run that the Hub has given no answer for yet. The next command hands them in again. */
  unanswered?: Array<{ label: string; reason: string }>;
  /** Of so many cases the Hub gave no judgement when it was given the records of all cases. The caller waits and gives the same command again. */
  unjudged?: number;
  /** The call of the writer that was named ended without a hand-back and left no new plan. Its case stands as it was, with the task it has. */
  nothing_left?: true;
  excluded?: Array<{ label: string; reason: string }>;
  /** The batches whose cases have all come to the end of their writing while others are still written: they can go to the devices. One that is there already comes first. */
  settled?: number[];
  /** The batches of which only the last cases are still written, while no case waits for its turn: they go without these where the devices would stand idle (functions/round-position.ts). */
  partly?: number[];
}
/** english: the failure line of a tool for the model whose file it refused. The one on the standard error is for people. turned_down: the Hub refused the content of the call, as it will each time (refusedContent). */
export interface ToolRun { code: number; stdout: string; stderr: string; english?: string; turned_down?: true; /** What kind of failure it is, where the tool ran in this process. */ failure?: Failure }
export type RunTool = (skill: string, tool: string, args: string[], stdin?: string) => Promise<ToolRun>;

const RECOMPOSER = 'case-compile:compile-recomposer', WRITER = 'case-compile:compile-writer', AUDITOR = 'case-fidelity:fidelity-auditor';
const NOTE_CHARS = 1500, FOUND_CHARS = 700;
const label = (stage: 'recompose' | 'write' | 'audit', k: string) => `${stage === 'recompose' ? '重组' : stage === 'write' ? '编写' : '审计'} ${k}`;
const taskFor = (c: CaseState, stage: 'recompose' | 'write' | 'audit', subagent_type: string, description: string): Action => ({ label: label(stage, c.k), sent: (c.sent = (c.sent ?? 0) + 1), subagent_type, description, ...(c.autoid ? { autoid: c.autoid } : {}), ...(c.title ? { title: c.title } : {}), ...(c.finished ? { finished: true as const } : {}) });
const RUNNING: Stage[] = ['recomposing', 'writing', 'auditing'];
/** What a tool said. The answer of a plan check with a dozen problems is longer than a task or a state should carry: what is cut says that it was. */
export const words = (run: ToolRun) => { const all = `${run.stderr.trim()}\n${run.stdout.trim()}`.trim(); return all.length > NOTE_CHARS ? `${all.slice(0, NOTE_CHARS)}… [${all.length - NOTE_CHARS} more characters]` : all; };

const NAMED = 5;
/** Of these cases how many there are, and the first of them as the mind map has them. */
export interface SomeCases { n: number; cases: Array<{ autoid: string; title?: string }> }
const some = (cases: readonly CaseState[]): SomeCases | undefined => (cases.length ? { n: cases.length, cases: cases.slice(0, NAMED).map((c) => ({ autoid: c.autoid, ...(c.title ? { title: c.title } : {}) })) } : undefined);
/** What came of a step, in fields. The workflow says it to people, in words of its own (CAME in workflows/compile-flow.js). What there is none of is left out. */
export type Came = { what: 'all_passed' | 'whole_begun' | 'whole_passed' | 'whole_failed' | 'whole_ended' | 'whole_not_again' | 'whole_stands' | 'whole_records' | 'nothing_to_run' | 'plans_refused' | 'split' | 'unjudged' | 'still_waiting' | 'ruled' | 'none_waiting' | 'taken_up' | 'nothing_to_compile' | 'device_defects' | 'runs_again' | 'passed_since' | 'same_manuals' | 'same_documents' | 'renewed' | 'rebooked' | 'refused_elsewhere' } & Record<string, unknown>;
const brought = (what: Came['what'], facts: Record<string, unknown> = {}): { came: Came[] } => ({ came: [{ what, ...Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined && value !== 0)) }] });

export function spawnTool(skillsRoot: string): RunTool {
  return (skill, tool, args, stdin) => new Promise((done) => {
    const child = spawn(process.execPath, [join(skillsRoot, skill, 'tools', tool), ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (c) => { stdout += c; }); child.stderr.on('data', (c) => { stderr += c; });
    child.on('error', (error) => done({ code: 1, stdout, stderr: stderr + error.message }));
    child.on('close', (code) => done({ code: code ?? 1, stdout, stderr }));
    // A tool that ends before it has read its input is judged by its exit code and its output, not by the failed write.
    child.stdin.on('error', () => undefined);
    child.stdin.end(stdin ?? '');
  });
}

export function startTool(skillsRoot: string): StartTool {
  return (skill, tool, args, stdin) => {
    const child = spawn(process.execPath, [join(skillsRoot, skill, 'tools', tool), ...args], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('error', () => undefined); child.stdin.on('error', () => undefined);
    child.stdin.end(stdin ?? '');
    child.unref();
  };
}

function optValue(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}
const pickOpts = (args: readonly string[], map: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(map).flatMap(([flag, key]) => { const v = optValue(args, `--${flag}`); return v !== undefined ? [[key, v]] : []; }));
const splitCsv = (v: string | undefined): string[] | undefined => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined);

function stdinLinesByPosition(stdin: string | undefined): string[] {
  const lines = (stdin ?? '').split(/\r?\n/).map((line) => line.trim());
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

function defaultRunner(skillsRoot: string): RunTool {
  const external = spawnTool(skillsRoot);
  return async (skill, tool, args, stdin) => {
    if (skill !== 'case-compile') return external(skill, tool, args, stdin);
    const val = (name: string) => optValue(args, name), lines = stdinLinesByPosition(stdin);
    try {
      if (tool === 'check-plan.ts') return runCheckPlan(args);
      if (tool === 'refused-in-plans.ts') return { code: 0, stdout: JSON.stringify(await refusedInPlans({ run: val('--run')!, plans: JSON.parse(val('--plans')!) as Array<{ file: string; own: string }> })) + '\n', stderr: '' };
      if (tool === 'command-tree.ts') return { code: 0, stdout: JSON.stringify(await checkCommandTree({ plans: val('--plans')!, run: val('--run')! })) + '\n', stderr: '' };
      if (tool === 'task-brief.ts') {
        const res = await writeTaskBrief(taskOptions(args));
        return { code: 0, stdout: `${res.dispatchPrompt}\n`, stderr: '' };
      }
      if (tool === 'refresh-late.ts') {
        const item = val('--item'), index = val('--index'), from = val('--from');
        const refreshed = await refreshLateDir({ origin: parseHubOrigin(val('--hub')!), bearer: lines[0] ?? '', run: val('--run')!, dir: val('--dir')!, ...(from ? { from } : {}), ...(item ? { items: [item] } : {}), ...(index ? { indices: [index] } : {}) });
        return { code: 0, stdout: JSON.stringify(refreshed) + '\n', stderr: '' };
      }
      if (tool === 'round-booking.ts') return { code: 0, stdout: JSON.stringify(await roundBookingOf({ hub: val('--hub')!, bearer: lines[0] ?? '', open: (await readJson(val('--open')!)) as Record<string, unknown>, booking: val('--booking')! })) + '\n', stderr: '' };
      if (tool === 'whole-workbooks.ts') return { code: 0, stdout: JSON.stringify(await planWhole(JSON.parse(val('--cases')!) as PassedCase[], await readJson(val('--profile')!).catch(() => null))) + '\n', stderr: '' };
      if (tool === 'open-batch.ts' && val('--whole') === 'yes') return { code: 0, stdout: JSON.stringify(await openForAllCasesOf({ hub: val('--hub')!, bearer: lines[0] ?? '', openFile: val('--open')! })) + '\n', stderr: '' };
      if (tool === 'open-batch.ts') return { code: 0, stdout: JSON.stringify(await openBatchRunsToFile({ hub: val('--hub')!, bearer: lines[0] ?? '', openFile: val('--open')!, batch: Number(val('--batch')), also: splitCsv(val('--also')) })) + '\n', stderr: '' };
      if (tool === 'fidelity-brief.ts') return { code: 0, stdout: JSON.stringify(await buildFidelityBriefs({ run: val('--run')!, plans: val('--plans')!, out: val('--out')! })) + '\n', stderr: '' };
      if (tool === 'fidelity-apply.ts') return { code: 0, stdout: JSON.stringify(await applyFidelityBriefs({ run: val('--run')!, plans: val('--plans')!, briefs: val('--briefs')!, ...pickOpts(args, { into: 'into' }) })) + '\n', stderr: '' };
      if (tool === 'download-run.ts') return { code: 0, stdout: JSON.stringify(await downloadRunToDir({ hub: val('--hub')!, bearer: lines[0] ?? '', run: val('--run')!, out: val('--out')!, ...pickOpts(args, { 'history-reuse': 'historyReuse' }) })) + '\n', stderr: '' };
      if (tool === 'carry-plans.ts') {
        const exclude = splitCsv(val('--exclude')), rework = splitCsv(val('--rework')), advised = splitCsv(val('--advised'));
        return { code: 0, stdout: JSON.stringify(await carryPlansRun({ source: val('--source')!, target: val('--target')!, plans: val('--plans')!, sourcePlans: val('--source-plans')!, ...(exclude ? { exclude } : {}), ...(rework ? { rework } : {}), ...(advised ? { advised } : {}) })) + '\n', stderr: '' };
      }
      if (tool === 'open-compile.ts') {
        const scopePath = val('--scope'), exclude = splitCsv(val('--exclude')), reuseRun = val('--recompose-run'), reuseRec = val('--recompose-record');
        const scope = scopePath !== undefined ? JSON.parse(await readFile(resolve(scopePath), 'utf8')) as { words: string; cases: string[] } : undefined;
        const res = await openCompileToFile({ hub: val('--hub')!, bearer: lines[0] ?? '', ...pickOpts(args, { judge: 'judge' }), subject: val('--subject')!, product: val('--product')!, build: val('--build')!, booking: val('--booking')!, installRun: val('--install-run'), bookingAcquired: val('--booking-acquired') === 'yes', bookingFallback: val('--booking-fallback') === 'yes', previousPlan: val('--previous-plan'), whole: val('--whole'), quoted: val('--quoted'), out: val('--out')!, ...pickOpts(args, { version: 'version', autoid: 'autoid', contract: 'contract', inventory: 'inventory', profile: 'profile' }), ...(scope ? { scope } : {}), ...(exclude ? { exclude } : {}), ...(val('--evidence') ? { evidence: JSON.parse(val('--evidence')!) as string[] } : {}), ...(reuseRun && reuseRec ? { reuse: { run: reuseRun, record: reuseRec } } : {}) }, undefined, skillsRoot);
        return { code: 0, stdout: JSON.stringify(res.record) + '\n', stderr: '' };
      }
      throw new CallFailure('invalid_parameters', `未知内部工具 ${tool}`, '请检查流水线调用的工具名');
    } catch (error) {
      // A NotReady carries the words of the tool that threw it (what was not opened and what the Hub answered) and its exit code, as the
      // tool prints them when it is run as a command. It is no CallFailure: formatted as one, its words were lost and every one of them
      // read as an outage, so a start the Hub had refused was asked again without end. That the Hub is still reading the manuals is said in a line of its own (stillReading), which the
      // workflow waits on: without it a renewal under new manuals ended the compile.
      return { code: error instanceof NotReady ? error.exitCode : clientErrorExitCode(error), stdout: error instanceof OpenWait ? JSON.stringify(error.payload) + '\n' : '', stderr: (error instanceof NotReady ? error.message : formatClientCallError(error)) + '\n', failure: failureOf(error), ...(error instanceof NotReady ? error.code === 'turned_down' ? { turned_down: true as const } : {} : { english: englishCallError(error) }) };
    }
  };
}

/**
 * What the Hub answered for the record of a case: seen for people, english for the recomposer. The Hub's own statements stand in each in its language, in both in Chinese where the Hub gave no English, and in Chinese alone in `said`. `judged`: a check of the
 * record failed, or the hand-in was refused for something in it; a record that is neither satisfied nor judged was not checked to an end, and that says nothing of it.
 */
export function recordStatus(envelope: Record<string, unknown> | null, item: string): { satisfied: boolean; judged: boolean; seen: string; english: string; said?: string } {
  if (!envelope) return { satisfied: false, judged: false, seen: 'Hub 的答复里没有机器可读部分', english: 'the answer of the Hub has no machine-readable part' };
  if (envelope.acceptance !== 'accepted') {
    const errors = Array.isArray(envelope.errors) ? envelope.errors.filter(isRecord) : [];
    return { satisfied: false, judged: !uncheckedWhole(envelope), said: [...new Set(errors.map((e) => String(e.message ?? e.code)))].join('；'), seen: `整份提交没有被受理：${errors.map((e) => `${String(e.message ?? e.code)}${e.path ? `（${String(e.path)}）` : ''}${e.fix ? `；下一步：${String(e.fix)}` : ''}`).join('；') || '没有说明'}`,
      english: `the hand-in as a whole was not accepted: ${errors.map((e) => { const told = isRecord(e.english) ? { ...e, ...e.english } : e; return `${String(told.message ?? e.code)}${e.path ? ` (${String(e.path)})` : ''}${told.fix ? `. Next: ${String(told.fix)}` : ''}`; }).join('; ') || 'no reason given'}` };
  }
  const row = answerStatuses(envelope).find((one) => one.item === item);
  if (row === undefined) return { satisfied: false, judged: false, seen: '这一条不在 Hub 这次的结果里', english: 'this case is not in the answer of the Hub' };
  const requirement = row.requirements.find((r) => r.requirement === 'record');
  if (requirement?.status === 'satisfied') return { satisfied: true, judged: true, seen: 'record 要求已满足', english: 'the requirement "record" is satisfied' };
  const said = (requirement?.statements ?? []).slice(0, 8), told = saysInEnglish(envelope) ? (requirement?.english ?? []).slice(0, 8) : said;
  return { satisfied: false, judged: requirement?.failed === true, said: said.join('；'), seen: `这一条在分区 ${row.disposition}，record 要求为 ${requirement?.status ?? '没有得出结论'}${said.length ? `：${said.join('；')}` : ''}`,
    english: `the case is in ${row.disposition}, and its requirement "record" is ${requirement?.status ?? 'without a conclusion'}${told.length ? `: ${told.join('; ')}` : ''}` };
}

/**
 * The records for which a hand-in was refused as a whole: one quote that is not in the manuals is enough for that. It says nothing of the others, which go in again
 * without them. Empty where the Hub took the hand-in, or names none of its records.
 */
function refusedFor(envelope: Record<string, unknown> | null, items: readonly string[]): ReadonlySet<string> {
  if (!envelope || envelope.acceptance === 'accepted' || !Array.isArray(envelope.errors)) return new Set();
  const named = new Set(envelope.errors.filter(isRecord).map((error) => error.item));
  return new Set(items.filter((item) => named.has(item)));
}

const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'));
/** The prefixes the product declares read-only: `command_policy.read_only` of the run's run.json, the policy the brief was written from. */
const declaredReadOnly = (run: unknown): string[] => policyOf(isRecord(run) ? run.command_policy : null)?.read_only ?? [];
async function itemFiles(dir: string): Promise<Array<{ index: string; value: Record<string, unknown> }>> {
  const names = (await readdir(join(dir, 'items'))).filter((n) => n.endsWith('.json')).sort();
  const out = [];
  for (const name of names) { const value = await readJson(join(dir, 'items', name)); if (isRecord(value)) out.push({ index: name.slice(0, -5), value }); }
  return out;
}
const fieldsOf = (item: Record<string, unknown>) => (isRecord(item.fields) ? item.fields : {});
const autoidOf = (item: Record<string, unknown>) => { const f = fieldsOf(item); return typeof f.autoid === 'string' ? f.autoid : typeof f.case_id === 'string' ? f.case_id : ''; };
const nodeOf = (item: Record<string, unknown>) => {
  const f = fieldsOf(item), late = isRecord(f.recomposition_late) ? f.recomposition_late : {};
  if (typeof f.node === 'string') return f.node;
  if (typeof late.node === 'string') return late.node;
  if (isRecord(item.location) && typeof item.location.selector === 'string') return item.location.selector;
  const tail = typeof item.location === 'string' ? /\/(n\/[^/]+)$/.exec(item.location) : null;
  return tail ? tail[1]! : '';
};

/** A state as it is read: the number of subagents at once is Circle's now, not the one of the launch that wrote the file. */
const withWidth = (state: PipelineState): PipelineState => { state.width = agentsAtOnce(); return state; };
/**
 * The folder the rounds of this compile are kept in (its rework-, reopen-, renew- and deliver- directories, and what it reads from the devices): the work folder
 * for a compile that is not cut into scopes and for scope 1, the folder of the scope (compile-scopes/<n>) for the others. It is the folder of the first plan run.
 */
export const workRoot = (state: Pick<PipelineState, 'plan_dir' | 'plan_history'>): string => dirname(state.plan_history?.[0]?.dir ?? state.plan_dir);

export async function initState(recomposeDir: string, planDir: string, open: Record<string, unknown>, model: string): Promise<PipelineState> {
  const recompose = await itemFiles(recomposeDir), plan = await itemFiles(planDir);
  if (typeof open.recompose_run !== 'string' || typeof open.plan_run !== 'string') throw ofKind({ kind: 'folder_changed', what: 'open' }, new Error('open-compile.json 里没有 recompose_run 和 plan_run；先运行 open-compile.ts'));
  const cases: CaseState[] = [];
  // A scope of a compile cut into scopes keys its cases by their place in the whole selection (its record says how many cases come before it), so that the
  // work folder's cases/<k>, tasks/<k> and the labels of the subagents are one case's own and never another scope's.
  const offset = typeof open.scope_offset === 'number' ? open.scope_offset : 0;
  for (const [n, p] of plan.entries()) {
    const node = nodeOf(p.value);
    const r = recompose.find((row) => nodeOf(row.value) === node);
    if (!r) throw ofKind({ kind: 'run_lacks', what: 'case' }, new Error(`脚本编写运行的条目 ${String(p.value.id)}（节点 ${node}）在用例重组运行里找不到同一节点；两个运行不是同一份脑图，重新运行 open-compile.ts`));
    cases.push({ k: String(n + offset).padStart(2, '0'), autoid: autoidOf(p.value) || autoidOf(r.value), title: String(fieldsOf(p.value).title ?? p.value.label ?? ''), recompose: { index: r.index, item: String(r.value.id) }, plan: { index: p.index, item: String(p.value.id) }, stage: 'queued', attempts: { recompose: 0, write: 0 } });
  }
  for (const c of cases) { const batch = batchOfCase(open, c.autoid); if (batch !== null) c.batch = batch; }
  const reads = await deviceReadsOf(planDir, open);
  const hostReads = await hostReadsOf(planDir, open);
  return { schema: 'compile-pipeline@1', width: agentsAtOnce(), model, recompose_run: open.recompose_run, plan_run: open.plan_run, recompose_dir: recomposeDir, plan_dir: planDir, records_dir: join(dirname(planDir), 'records'), cases, judge: 'model', ...(reads ? { device_reads: reads } : {}), ...(hostReads ? { host_reads: hostReads } : {}) };
}
async function deviceReadsOf(planDir: string, open: Record<string, unknown>): Promise<PipelineState['device_reads']> {
  if (typeof open.booking !== 'string' || !open.booking || typeof open.inventory !== 'string' || !open.inventory) return undefined;
  try {
    const profile: unknown = JSON.parse(await readFile(join(planDir, 'sources', 'profile.json'), 'utf8'));
    const seat = isRecord(profile) && Array.isArray(profile.seats) ? profile.seats.find(isRecord) : undefined;
    if (!isRecord(profile) || !seat || typeof seat.device !== 'string' || !seat.device) return undefined;
    return { booking: open.booking, inventory: open.inventory, device: seat.device, ...(typeof profile.bed === 'string' && profile.bed ? { bed: profile.bed } : {}), lines: {}, asked: {} };
  } catch { return undefined; }
}
/** The environment that a plan run was opened for, out of the inventory it is bound to: its name, and its devices by their types. Null where the folder of the run does not say which one it is. */
async function bedOf(planDir: string): Promise<{ name?: string; devices: Array<{ name: string; type: string }> } | null> {
  const source = async (name: string): Promise<unknown> => JSON.parse(await readFile(join(planDir, 'sources', name), 'utf8')) as unknown;
  try {
    const rawInventory = await source('inventory.json');
    if (!isRecord(rawInventory) || !Array.isArray(rawInventory.beds)) return null;
    const rawProfile = await source('profile.json').catch(() => null);
    const bedName = isRecord(rawProfile) && typeof rawProfile.bed === 'string' && rawProfile.bed ? rawProfile.bed : undefined;
    const beds = rawInventory.beds.filter(isRecord);
    const selected = bedName ? beds.find((row) => row.name === bedName) : (beds.length === 1 ? beds[0] : undefined);
    if (!selected || !Array.isArray(selected.devices)) return null;
    const devices = selected.devices.flatMap((row) => (isRecord(row) && typeof row.name === 'string' && row.name.length > 0 && typeof row.type === 'string' ? [{ name: row.name, type: row.type }] : []));
    const name = typeof selected.name === 'string' && selected.name ? selected.name : bedName;
    return { ...(name ? { name } : {}), devices };
  } catch { return null; }
}
async function hostReadsOf(planDir: string, open: Record<string, unknown>): Promise<PipelineState['host_reads']> {
  if (typeof open.booking !== 'string' || !open.booking || typeof open.inventory !== 'string' || !open.inventory) return undefined;
  const bed = await bedOf(planDir), hosts = [...new Set(bed?.devices.filter((row) => ['client', 'server', 'router'].includes(row.type)).map((row) => row.name))];
  return hosts.length ? { booking: open.booking, inventory: open.inventory, ...(bed!.name ? { bed: bed!.name } : {}), hosts, files: {}, asked: {} } : undefined;
}

export type StartTool = (skill: string, tool: string, args: string[], stdin?: string) => void;
export interface Gates { run: RunTool; hub: string; token: string; start?: StartTool; /** Writes the state file now, so that a restart sees the hand-in that is about to be made (set by the command line only). */ save?: () => Promise<void>; /** The pipeline's clock, in milliseconds (Date.now unless a test gives its own). */ now?: () => number; /** When this command leaves the work that needs no subagent to the next one: the workflow ends a command that takes too long (set by the command line only). */ until?: number; /** What people are told beside the answer of this command, a line each (set by the command line only). */ notes?: string[] }
/** The workflow gives a command ten minutes. Records are handed in and finished plans are judged for five of them, and the state says what is left. */
const WORK_MS = 300_000;
/** What a renewal took along is gone through in commands of about this length, so that the name of each can say how far that is. On 2026-12-24 two commands of five minutes each said nothing. */
const ALONG_MS = 20_000;
const timeUp = (g: Partial<Gates>): boolean => g.until !== undefined && (g.now ?? Date.now)() > g.until;

async function dispatchRecompose(state: PipelineState, c: CaseState, gates: Pick<Gates, 'run'>, note?: string): Promise<Action> {
  const attempt = c.attempts.recompose + 1, previous = c.carry, decisions = decisionsOn(c, await scopeCard());
  note = noteFor(c, note);
  if (previous !== undefined) c.carry = previous;
  const brief = await gates.run('case-compile', 'task-brief.ts', ['--role', 'recompose', '--case', c.autoid, '--brief', join(state.recompose_dir, 'items', `${c.recompose.index}.json`), '--out', join(state.records_dir, `${c.recompose.index}.json`), '--task-file', join('tasks', 'recompose', `${c.k}-${attempt}.md`), '--run', state.recompose_dir, ...(note ? ['--note', note] : [])]);
  if (brief.code !== 0) throw ofKind({ kind: 'task_not_made', what: 'recompose', autoid: c.autoid }, new Error(`生成重组任务失败（${c.autoid}）：${words(brief)}`));
  if (decisions.length) c.told = decisions; else delete c.told;
  c.stage = 'recomposing'; c.attempts.recompose = attempt; delete c.pending; delete c.record_asked;
  return (c.action = taskFor(c, 'recompose', RECOMPOSER, brief.stdout.trim()));
}
/**
 * A case's plan directory holds its one plan file. A scratch file a writer leaves beside it (a probe.json, say) is read as a plan by the gates that scan the directory, which then refuse the case every time.
 * With `beside`, the files the plan names, every other file goes: no writer can delete one, and what a round gave up would be taken for a later script of that name.
 */
export async function pruneStrayPlanFiles(plansDir: string, expectedFile: string, beside?: readonly string[]): Promise<void> {
  for (const name of await readdir(plansDir).catch(() => [] as string[])) {
    if (name !== expectedFile && (beside ? !isAmong(name, beside) : name.endsWith('.json'))) await rm(join(plansDir, name), { force: true }).catch(() => undefined);
  }
}
/** What the program read of a case for which its author wrote no expected result, in its own words for people: there is nothing to check, and the check of the record refuses every recomposition of it. Undefined for any other case. */
async function withoutExpectation(state: PipelineState, c: CaseState): Promise<string | undefined> {
  const item: unknown = await readJson(join(state.recompose_dir, 'items', `${c.recompose.index}.json`)).catch(() => null), { atoms, missing } = isRecord(item) ? fieldsOf(item) : {};
  return Array.isArray(atoms) && !atoms.some((atom) => isRecord(atom) && atom.kind === 'expectation') && Array.isArray(missing) && missing.length ? missing.join('；') : undefined;
}
const digestOf = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

function writerFile(c: CaseState): string {
  const path = `cases/${c.k}/plan/${c.plan.index}.json`;
  if (!/^cases\/\d+\/plan\/\d+\.json$/.test(path)) throw new CallFailure('invalid_parameters', `--state 里的编写目标为 ${path}`, '用例序号和自动化用例文件的序号只能是数字', inEnglish(`the plan file of the state is ${path}`, 'The number of the case and of the plan are digits'));
  const file = resolveInsideCwd(resolveCwdRoots(), path, '--state');
  if (file.lexical !== file.canonical) throw ofKind({ kind: 'folder_changed', what: 'plan', k: c.k }, new CallFailure('invalid_parameters', `--state 里的编写目标 ${path} 经过符号链接`, '编写目标须为工作目录内的普通文件，路径中不能有符号链接', inEnglish(`the plan file ${path} is reached through a symbolic link`, 'The plan is a regular file inside the work folder, without a symbolic link in its path')));
  return path;
}

/** What a writer left, as one plan with the texts of the files beside it, and the bytes of that plan. `apart`: the file itself does not hold these bytes. */
async function writerPlan(path: string): Promise<{ plan: unknown; bytes: Buffer; files: string[]; over: string[]; apart: boolean } | null> {
  const found = await ownFile(path);
  if (found === null) return null;
  if (typeof found === 'string') throw ofKind({ kind: 'folder_changed', what: 'plan', k: path.split('/')[1]! }, new CallFailure('invalid_parameters', `--state 里的编写目标 ${path} 不符合文件要求`, '目标须为当前用户独有写权限的普通文件，只有一个硬链接，大小不超过 Hub 客户端读取文件的上限', inEnglish(`the plan file ${path} ${found}`, 'The plan is a regular file with one hard link that only its owner can write')));
  let written: unknown = null;
  try { written = JSON.parse(found.toString('utf8')); } catch { /* left unfinished: its bytes are what there is */ }
  const { plan, files, over } = await gather(written, dirname(path));
  return { plan, bytes: wholeBytes(found, written, plan), files, over, apart: plan !== written };
}
const writerBytes = async (path: string): Promise<Buffer | null> => (await writerPlan(path))?.bytes ?? null;
/** Puts a plan in the place of the one a writer left. The files that it holds the texts of now go after it: until then a text is in both, and the one in the plan is taken. */
async function putPlan(path: string, bytes: string | Uint8Array, files: readonly string[]): Promise<void> {
  await replaceFile(path, bytes);
  for (const name of files) await rm(join(dirname(path), name), { force: true });
}
/**
 * The gates and the audit read the folder. A renewal that could not open its run, or whose state was not kept, has given the plan back in files already; a start that is not told of the
 * new pack goes on from the state before.
 */
async function makeWhole(c: CaseState): Promise<void> {
  const path = writerFile(c), left = await writerPlan(path).catch(() => null);
  if (left && (left.apart || left.over.length)) await putPlan(path, left.bytes, [...left.files, ...left.over]);
}
/** The same plan in other words is still what ran, and what its writer found. */
function sameInWords(c: CaseState, before: string | Uint8Array, after: string | Uint8Array): void {
  for (const name of ['ran_sha256', 'draft_sha256', 'passed_sha256'] as const) if (isPlan(c[name], Buffer.from(before))) c[name] = planDigest(Buffer.from(after));
}

/** The plan as its writer handed it in, kept outside plan/ (whose other files are removed): the audit writes the converted plan over the draft, and a writer that is given that can only write the whole of it again. */
const draftFile = (c: CaseState): string => join('cases', c.k, 'source', `${c.plan.index}.json`);
/** A plan is back in the place of a later one, and so is its draft. Where that was not kept, the draft of the later plan goes all the same: the next writer of the case would get it as the plan in his file (giveBackDraft). */
async function takeDraft(c: CaseState, from: string): Promise<void> {
  if (!existsSync(from)) { await rm(draftFile(c), { force: true }); return; }
  await mkdir(dirname(draftFile(c)), { recursive: true });
  await replaceFile(draftFile(c), await readFile(from));
}
/**
 * The record of a case as the Hub gave it back, from the run that the compile is at, or from the newest one before it that has it: behind a renewal the new run has none until the record is handed in again. What a recomposer writes, which records-accepted
 * keeps, does not say how the expected results of the author are told apart.
 */
function recordOfCase(state: PipelineState, c: CaseState, item: unknown): Record<string, unknown> | undefined {
  for (const { run, dir } of [...(state.plan_history ?? []), { run: state.plan_run, dir: state.plan_dir }].reverse()) {
    let late: ReturnType<typeof readLateFile> = null;
    // A file of an earlier run that cannot be read says nothing here; that of the present one is refused as ever.
    try { late = readLateFile(dir, run); } catch (error) { if (dir === state.plan_dir) throw error; }
    const record = recompositionRecordOf(dir === state.plan_dir ? item : { id: c.plan.item }, late);
    if (record !== undefined) return record;
  }
  return undefined;
}
/** The files that stand beside the draft its writer is given, or null where the plan file holds no draft. Without its record a cell with several expected results counts for a single one, and the draft lost which of them each of its checks serves. */
async function giveBackDraft(state: PipelineState, c: CaseState): Promise<string[] | null> {
  const file = writerFile(c), found = await writerPlan(file).catch(() => null), now = found?.plan ?? null, kept = await readJson(draftFile(c)).catch(() => null);
  const draft = isPlanIr(now) ? now : now !== null && isPlanIr(kept) ? kept : null;
  if (found === null || draft === null) return null;
  // A rework of the pack before may have put the draft in place already; the plan it was sent as is then the ready one.
  const whole = await withToolTexts(draft as unknown as Record<string, unknown>, isPlanIr(now) ? await readJson(join('cases', c.k, 'ready', `${c.plan.index}.json`)).catch(() => null) : now);
  if (whole === null) return null;
  if (whole !== (draft as unknown)) c.old_tools = [...new Set(toolCalls(draft as unknown as Record<string, unknown>).map(({ file }) => String(file.path)))];
  // Each copy of a check in the tables of a plan was one more place to change: a draft goes back without what the program writes again.
  const item = await readJson(join(state.plan_dir, 'items', `${runIndex(c)}.json`)).catch(() => null);
  const { plan, files } = spread(isPlanIr(whole) ? withoutDefaults(whole as unknown as Record<string, unknown>, item, recordOfCase(state, c, item)) : whole);
  if (plan !== now || found.apart) {
    // The files stand before the plan that needs them: a command stopped in between leaves a plan that has the texts itself.
    for (const [name, text] of files) await replaceFile(join(dirname(file), name), text);
    await putPlan(file, plan === kept ? await readFile(draftFile(c)) : planText(plan), found.files.filter((name) => !isAmong(name, files.keys())));
    if (isPlanIr(now)) sameInWords(c, found.bytes, (await writerBytes(file))!);
  }
  return [...files.keys()];
}
const SENT_PART = /^printf %s ([A-Za-z0-9+/=]+) (>>?)(\/tmp\/[A-Za-z0-9_.-]+)\.b64( && base64 -d )?/;
/**
 * A draft written for case-compile 3.38 may name a tool that pack carried for test hosts, which no check knows any more. The text of the tool went to the
 * host with the plan, so the draft gets it back as the text of a file. A draft that has given the file another name since then gets it from another case that
 * sent the same tool. Null where no plan holds it: the writer then keeps the plan as it was sent.
 */
async function withToolTexts(draft: Record<string, unknown>, sent: unknown): Promise<Record<string, unknown> | null> {
  if (!toolCalls(draft).length) return draft;
  const texts = sentFiles(sent), given = structuredClone(draft);
  for (const { file } of toolCalls(given)) {
    const text = texts?.get(String(file.path)) ?? await toolElsewhere(String(file.tool));
    if (text === null) return null;
    delete file.tool; file.content = text;
  }
  return given;
}
const toolCalls = (plan: Record<string, unknown>) => [...(Array.isArray(plan.steps) ? plan.steps : []), ...(Array.isArray(plan.blocks) ? plan.blocks.map((block) => (isRecord(block) ? block.call : null)) : [])]
  .filter((call): call is Record<string, unknown> & { file: Record<string, unknown> } => isRecord(call) && isRecord(call.file) && call.file.tool !== undefined);
async function toolElsewhere(tool: string): Promise<string | null> {
  for (const k of (await readdir('cases').catch(() => [] as string[])).sort()) for (const name of await readdir(join('cases', k, 'source')).catch(() => [] as string[])) {
    const kept = await readJson(join('cases', k, 'source', name)).catch(() => null), call = isRecord(kept) ? toolCalls(kept).find(({ file }) => file.tool === tool) : undefined;
    const text = call && sentFiles(await readJson(join('cases', k, 'ready', name)).catch(() => null))?.get(String(call.file.path));
    if (text !== undefined) return text;
  }
  return null;
}
/** The files a plan as it was sent put on its hosts, by path; null where a part of one cannot be read. */
function sentFiles(sent: unknown): Map<string, string> | null {
  const open = new Map<string, string>(), texts = new Map<string, string>();
  for (const line of planCommandLines(sent)) {
    const [, part, how, path, last] = SENT_PART.exec(line) ?? [];
    if (part === undefined || path === undefined) continue;
    open.set(path, (how === '>' ? '' : open.get(path) ?? '') + part);
    if (last === undefined) continue;
    const bytes = Buffer.from(open.get(path)!, 'base64');
    try { texts.set(path, (line.includes('| gzip -d ') ? gunzipSync(bytes) : bytes).toString('utf8')); } catch { return null; }
  }
  return texts;
}
/** The case goes back to its writer after a device run: the plan file is what ran, and the writer has to leave another. */
async function giveBackRun(state: PipelineState, c: CaseState): Promise<void> {
  const file = writerFile(c);
  await pruneStrayPlanFiles(dirname(file), basename(file), await giveBackDraft(state, c) ?? []);
  const bytes = await writerBytes(file);
  if (bytes) c.ran_sha256 = planDigest(bytes); else delete c.ran_sha256;
  delete c.passed_sha256;
}

/** The audit folder is of one plan as one run reads it: a brief left in it without a verdict would be taken for the audit of the next. */
async function setAuditAside(c: CaseState): Promise<void> {
  const audits = join('cases', c.k, 'audit');
  if (existsSync(audits)) await rename(audits, join('cases', c.k, `audit-${c.attempts.write}-${Date.now()}`)).catch(() => undefined);
}

/** A plan of which no draft is kept names the record it was written from. After a renewal the Hub has another one for the case, and its check refuses the plan for a field that no writer fills. */
async function boundToRecord(state: PipelineState, c: CaseState): Promise<void> {
  const file = writerFile(c), own = await readJson(file).catch(() => null), proof = overlayOf(readLateFile(state.plan_dir, state.plan_run), c.plan.item)?.recomposition, bound = ofRecord(own, proof);
  if (own === null || !isRecord(proof) || bound === own) return;
  const before = (await writerBytes(file))!, written = collapseJsonText(planText(bound));
  await replaceFile(file, written);
  sameInWords(c, before, written);
}

/**
 * What became of the plan in the file of its next writer (HeldPlan.was), which nothing in the file says. The task called a plan that had passed four times "the plan of round 3" and showed the failure of
 * that round as the last run. Of a state that an earlier pack wrote, without the digest of what ran, nothing is said.
 */
function heldWas(c: CaseState, bytes: Uint8Array | null): string | undefined {
  if (bytes === null) return undefined;
  if (c.device_passed === true || isPlan(c.passed_sha256, bytes)) return 'passed';
  if (c.unsettled_rounds !== undefined) return 'silent';
  if (!c.prior?.length) return 'new';
  return c.ran_sha256 === undefined ? undefined : isPlan(c.ran_sha256, bytes) ? c.prior.at(-1)!.settled ? 'settled' : 'ran' : 'new';
}

/**
 * A plan that failed in a run for delivery runs there once more as it is, and so does one whose failure in the run of all cases was laid on something that passes. Nobody writes for them, and no history has that run (rework). Where the checks, an audit or the Hub
 * send such a plan back before it has run again, its writer gets that run with it: until 3.53.0 he read that no device had run the plan. It does not run again as it is then, but where its writer may leave it so (hear).
 */
async function withItsRun(state: PipelineState, c: CaseState): Promise<void> {
  const left = await writerBytes(writerFile(c));
  if (left === null || c.device_passed === true || c.unsettled_rounds !== undefined || isPlan(c.ran_sha256, left) || !await doTheSame(readyFile(c), writerFile(c))) return;
  const last = await lastFailedRun(state, c), plan = last?.newest && !neverSent(last.row) && !inHistory(c, last) ? await planIn(dirname(last.dir), c.plan.item, c.plan.index) : null;
  if (plan === null || !await doTheSame(plan.file, readyFile(c))) return;
  const round = c.prior?.length ?? 0, plans = join('cases', c.k, `ran-${round + 1}`), ran = (await rowsOfRound(last!.dir))!, others = await repliesOfOthers(ran.get(c.autoid)!);
  await keepPlan(state, c, ran, plans);
  await intoHistory(c, { ran, plans, notesDir: last!.notes, ...(others.length ? { misread: new Map([[c, others]]) } : {}) });
  if (c.finished === undefined) c.prior!.at(-1)!.settled = true;
  // The round that the case is in stays the same one: what it has used of that is not open again.
  for (const key of ['audit_rewrite', 'write_again'] as const) if (c[key] === round) c[key] = round + 1;
  await giveBackRun(state, c);
}

async function dispatchWrite(state: PipelineState, c: CaseState, gates: Pick<Gates, 'run'> & Partial<Gates>, note?: string): Promise<Action> {
  const file = writerFile(c), decisions = decisionsOn(c, await scopeCard());
  // Before the task is made: what comes back while it is made does not count for read.
  const returns = await returnsDigest(process.cwd());
  await saidAsOfNow(state, c, returns, gates);
  await pruneStrayPlanFiles(join('cases', c.k, 'plan'), `${c.plan.index}.json`);
  await setAuditAside(c);
  const attempt = c.attempts.write + 1, previous = c.carry;
  if (c.left_nothing !== undefined) c.carry = [c.left_nothing, previous].filter(Boolean).join(' ');
  note = [noteFor(c, note), c.audit_before].filter(Boolean).join('\n') || undefined;
  if (previous !== undefined) c.carry = previous;
  await withItsRun(state, c);
  // The task reads the output file itself and says what it holds (writer-task-inputs.ts).
  if (await giveBackDraft(state, c) === null) await boundToRecord(state, c);
  const tools = c.old_tools ?? [];
  const given = [await siblingReference(state, c), await deviceReadReference(state, c, gates).catch(() => undefined),
    tools.length && `${tools.join(' and ')} in your plan was a tool of an earlier version of this pack, and the step may stay as it is. The lines of the file with add_argument give its options`].filter(Boolean).join('\n');
  const prior = c.prior ?? [];
  const history = prior.length ? ['--round', String(prior.length + 1), ...(roundLimit(c) !== MAX_ROUNDS ? ['--round-limit', String(roundLimit(c))] : []), '--prior-plans', prior.map((p) => p.plans).join(','), '--prior-returns', prior.map((p) => p.returns).join(','), ...(prior.some((p) => p.notes) ? ['--prior-notes', prior.map((p) => p.notes ?? '-').join(',')] : [])] : [];
  const task = join('tasks', 'write', prior.length ? `${c.k}-r${prior.length + 1}-${attempt}.md` : `${c.k}-${attempt}.md`);
  const found = await writerBytes(file), held = heldWas(c, found);
  // The plan of the run that passed ends here. What an audit found in it is said beside that run from now on.
  const passedIn = c.passed_before ?? c.passed_in, why = foundIn(c.audit_note ?? c.audit_before);
  if (held === 'passed' && passedIn !== undefined && why !== undefined) c.refused_pass = { in: passedIn, why };
  if (held === 'passed' && why !== undefined && state.volume === undefined && c.advised !== undefined && existsSync(advisedFile(c))) await keepPassed(state, c, passedIn);
  const brief = await gates.run('case-compile', 'task-brief.ts', ['--role', 'write', '--case', c.autoid, '--brief', join(state.plan_dir, 'briefs', `${runIndex(c)}.md`), '--out', join('cases', c.k, 'plan', `${c.plan.index}.json`), '--task-file', task, '--run', state.plan_dir, ...history, ...(note ? ['--note', note] : []), ...(given ? ['--given', given] : []), ...(held ? ['--held', held] : []), ...(c.refused_pass ? ['--refused-pass', JSON.stringify(c.refused_pass)] : [])]);
  if (brief.code !== 0) throw ofKind({ kind: 'task_not_made', what: 'write', autoid: c.autoid }, new Error(`生成编写任务失败（${c.autoid}）：${words(brief)}`));
  c.draft_sha256 = found ? planDigest(found) : '';
  if (returns === null) delete c.returns_sent; else c.returns_sent = returns;
  // The check of his own says to a writer what the devices have refused so far.
  if (c.finished) c.finished.draft ??= c.draft_sha256; else delete c.owed_refused;
  // Taken anew: the digest that a pack before 3.43 left does not know the plan again once a writer has said in it what it could not settle.
  if (decisions.length) c.told = decisions; else delete c.told;
  if (held === 'passed') c.passed_sha256 = c.draft_sha256; else if (held === 'ran' || held === 'settled') c.ran_sha256 = c.draft_sha256;
  c.stage = 'writing'; c.attempts.write = attempt; delete c.left_nothing; delete c.old_tools; delete c.pending; delete c.device_passed; delete c.taken_along; delete c.first_findings; delete c.passed_before; c.audits = 0;
  const lacks = await lackedChecks(state.plan_dir);
  c.action = { ...taskFor(c, 'write', WRITER, brief.stdout.trim()), ...(lacks.length ? { lacks } : {}) };
  return c.action;
}
const READS_PER_COMPILE = 40, PACKAGES_PER_COMPILE = 12, READ_WAIT_MS = 600_000, READ_MISSES_END = 3, READ_TRIES = 3;
/** What a read waits for the Hub: a little less than the pipeline counts, so that the reason of a late one stands before it is sent again. */
const READ_WAIT = ['--wait', String(READ_WAIT_MS / 1000 - 60)];
/**
 * A read that is sent and not waited for: its text once that is there, else the file it will be in, or that it brought nothing. One that brought nothing in its time is sent
 * again, three times in all. On 2026-12-23 the Hub answered eight reads sent at once after two and a half minutes; their senders had given up after two, nothing asked again,
 * and no writer of that compile was told which Python packages the test hosts have. `busy`: a batch of the compile is out for its test execution, and the Hub refuses every read. One sent
 * then is none of the three ('held'), and it is sent again when the batch is back. One that brought nothing three times is not asked again, whether a batch is out or not.
 */
async function sentRead(reads: { asked: Record<string, number>; tries?: Record<string, number> }, files: Record<string, string>, name: string, target: string, send: ((file: string) => void) | undefined, first: boolean, now: number, busy: boolean): Promise<{ file: string; text: string | null } | 'missed' | 'held' | null> {
  const kept = files[name], text = kept === undefined ? null : await readFile(kept, 'utf8').catch(() => null);
  if (kept !== undefined && text !== null) return { file: kept, text };
  const late = now - (reads.asked[name] ?? 0) > READ_WAIT_MS, tries = reads.tries?.[name] ?? (kept === undefined ? 0 : 1), file = kept ?? target;
  if (send && (kept === undefined ? first : !busy && (tries === 0 || late && tries < READ_TRIES))) {
    try {
      await mkdir(dirname(file), { recursive: true });
      for (const old of [file, whyFile(file)]) await rm(old, { force: true });
      send(file);
    } catch { return null; }
    files[name] = file; reads.asked[name] = now;
    if (busy || kept !== undefined) (reads.tries ??= {})[name] = busy ? 0 : tries + 1;
    return busy ? 'held' : { file, text: null };
  }
  if (kept === undefined) return null;
  return busy && tries < READ_TRIES ? 'held' : existsSync(whyFile(kept)) ? 'missed' : late ? null : { file: kept, text: null };
}
/** Three reads have had their time and not one has come: nothing new is asked. One sent while a batch was out says nothing of the environment. */
const noneCome = (reads: { asked: Record<string, number>; tries?: Record<string, number> }, files: Record<string, string>, now: number): boolean =>
  Object.entries(reads.asked).filter(([name, at]) => now - at > READ_WAIT_MS && reads.tries?.[name] !== 0).length >= READ_MISSES_END && !Object.values(files).some((kept) => existsSync(kept));
/** The lines of a kept read behind its header. A prompt with nothing behind it is none: an output that was only that was listed as one line. */
const linesOf = (text: string): number => text.replace(/\r?\n$/, '').split(/\r?\n/).slice(2).filter((line) => !promptAlone(line)).length;
async function hostReadReference(state: PipelineState, gates: Pick<Gates, 'run'> & Partial<Gates>, own?: string): Promise<string | undefined> {
  const reads = state.host_reads, hostReads = join(workRoot(state), HOST_READS_DIRECTORY);
  const now = Date.now();
  const have: Array<{ host: string; file: string; lines: number }> = [];
  const coming: Array<{ host: string; file: string }> = [], missed: string[] = [], held: string[] = [];
  const seenFiles = new Set<string>();
  if (reads) {
    reads.asked ??= {};
    const none = noneCome(reads, reads.files, now), busy = (await batchesOut(state)).length > 0;
    const { start, hub, token } = gates;
    // A state of an earlier pack has three hosts here and the others in packages, or nowhere.
    if (!Object.keys(reads.files).some((name) => name.startsWith('host-'))) { reads.hosts = [...new Set([...reads.hosts, ...(await hostReadsOf(state.plan_dir, reads))?.hosts ?? []])]; delete reads.packages; }
    const probes = ([['host', HOST_LINE], ['python', HOST_PACKAGES_LINE]] as const).flatMap(([kind, line]) => reads.hosts.map((host) => ({ host, name: `${kind}-${host}`, line })));
    const ask = async (host: string, name: string, file: string, line: string) => {
      const send = start && hub && token ? (out: string) => start('case-compile', 'host-read.ts', ['--hub', hub, '--booking', reads.booking, '--inventory', reads.inventory, '--host', host, '--line', line, '--out', out, ...(reads.bed ? ['--bed', reads.bed] : []), ...READ_WAIT], `${token}\n`) : undefined;
      const got = await sentRead(reads, reads.files, name, join(hostReads, readFileName(file)), send, !none, now, busy);
      if (reads.files[name] !== undefined) seenFiles.add(reads.files[name]!);
      return got;
    };
    const packages = new Map<string, { host: string; folder: string }>();
    for (const { host, name, line } of probes) {
      const got = await ask(host, name, name, line);
      if (got === 'missed') missed.push(host);
      else if (got === 'held') held.push(host);
      else if (got?.text !== null && got?.text !== undefined) {
        have.push({ host: name, file: got.file, lines: linesOf(got.text) });
        const python = line === HOST_PACKAGES_LINE ? pythonOf({ host, text: got.text }) : null;
        for (const one of python?.packages ?? []) if (python!.folder !== null && !packages.has(one)) packages.set(one, { host, folder: python!.folder });
      } else if (got) coming.push({ host: name, file: got.file });
    }
    // What the self-check compares the scripts of a plan with (functions/package-names.ts). A package of one version is the same on every host and is read once. No writer is told of it.
    for (const [one, { host, folder }] of [...packages].slice(0, PACKAGES_PER_COMPILE)) {
      const lines = packageLines(folder, one), files = answerFiles(one), came: Record<'structure' | 'values', string[]> = { structure: [], values: [] };
      // An answer that was cut off is gone on with where it ends, one read after the other.
      if (lines) for (const kind of ['structure', 'values'] as const) for (let part = 1, line: string | null = lines[kind]; line !== null && part <= ANSWER_PARTS; part++) {
        const name = partFile(files[kind], part), got = await ask(host, name, name, line), text = got !== null && typeof got === 'object' ? got.text : null;
        if (text === null) break;
        came[kind].push(text);
        const after = came.structure.length ? goesOnAfter(came.structure[0]!, came[kind]) : null;
        line = after === null ? null : packageLine(kind, folder, one, after);
      }
    }
  }
  const extra = (await readdir(hostReads).catch(() => [] as string[])).filter((name) => name.endsWith('.txt')).sort();
  for (const name of extra) {
    const file = join(hostReads, name);
    if (seenFiles.has(file)) continue;
    const text = await readFile(file, 'utf8').catch(() => null);
    if (text === null) continue;
    seenFiles.add(file);
    have.push({ host: name.replace(/\.txt$/, ''), file, lines: linesOf(text) });
  }
  return hostReadNote(have, coming, own, missed, held);
}
async function deviceReadReference(state: PipelineState, c: CaseState, gates: Pick<Gates, 'run'> & Partial<Gates>): Promise<string | undefined> {
  const hostNote = await hostReadReference(state, gates, c.k).catch(() => undefined);
  const reads = state.device_reads;
  let deviceNote: string | undefined;
  if (reads) {
    const brief = await readFile(join(state.plan_dir, 'briefs', `${runIndex(c)}.md`), 'utf8').catch(() => null);
    if (brief !== null) {
      const now = Date.now(), { start, hub, token } = gates;
      reads.asked ??= {};
      const none = noneCome(reads, reads.lines, now), busy = (await batchesOut(state)).length > 0;
      const have: Array<{ line: string; file: string; lines: number }> = [], coming: Array<{ line: string; file: string }> = [], missed: string[] = [], held: string[] = [];
      const prefixes = declaredReadOnly(await readJson(join(state.plan_dir, 'run.json')).catch(() => null));
      for (const line of readableLines(brief, prefixes, 12)) {
        if (have.length + coming.length + held.length >= READ_LINES_PER_CASE) break;
        const send = start && hub && token ? (out: string) => start('case-compile', 'device-read.ts', ['--hub', hub, '--booking', reads.booking, '--inventory', reads.inventory, '--device', reads.device, '--line', line, '--out', out, ...(reads.bed ? ['--bed', reads.bed] : []), ...READ_WAIT], `${token}\n`) : undefined;
        const got = await sentRead(reads, reads.lines, line, join(workRoot(state), READS_DIRECTORY, readFileName(line)), send, !none && Object.keys(reads.lines).length < READS_PER_COMPILE, now, busy);
        if (got === 'missed') missed.push(line);
        else if (got === 'held') held.push(line);
        else if (got?.text !== null && got?.text !== undefined) have.push({ line, file: got.file, lines: linesOf(got.text) });
        else if (got) coming.push({ line, file: got.file });
      }
      deviceNote = deviceReadNote(reads.device, have, coming, missed, held);
    }
  }
  return [deviceNote, hostNote].filter(Boolean).join('\n') || undefined;
}
/** What a plan that passed shows another writer, beside the plan itself: of the draft its writer handed in, whose form a writer has to write, or of the plan that was sent where none was kept or it names a tool this pack does not have. */
const provedFile = (c: CaseState): string => join('cases', c.k, 'proved', `${c.plan.index}.json`);
async function showProved(c: CaseState): Promise<void> {
  const kept = await readJson(draftFile(c)).catch(() => null), draft = isPlanIr(kept) && !toolCalls(kept as unknown as Record<string, unknown>).length ? kept : null;
  const { text, files } = provedPlan(draft ?? await readJson(join('cases', c.k, 'plan', `${c.plan.index}.json`))), dir = dirname(provedFile(c));
  await mkdir(dir, { recursive: true });
  for (const file of files) await replaceFile(join(dir, file.name), file.text);
  await replaceFile(provedFile(c), text);
}

export async function siblingReference(state: PipelineState, c: CaseState): Promise<string | undefined> {
  const text = (path: string) => readFile(path, 'utf8').catch(() => null);
  let record: unknown = null;
  try { record = JSON.parse((await text(join(state.plan_dir, 'records', `${runIndex(c)}.json`))) ?? 'null'); } catch { record = null; }
  // A rejected command that traces to an adapted command of the frozen recomposition is named by its position, so the writer need not guess where it came from.
  const latest = c.prior?.at(-1);
  const origins = latest && latest.attribution !== 'target_side' && c.prior_rejections?.length
    ? rejectedAdaptations(record, state.recompose_run, c.autoid, c.prior_rejections) : [];
  const origin = origins.length
    ? `The recomposition record ${join(state.plan_dir, 'records', runIndex(c) + '.json')} holds ${origins.length} adapted command(s) that match a command the device rejected: ${origins.map((o) => `${o.pointer} (round ${o.round})`).join(', ')}`
    : undefined;
  const needed = neededShapes(await readBriefCommands(state.plan_dir, runIndex(c)), record), own = ownCommands(record);
  if (needed.size === 0 && own.length === 0) return origin;
  const authorOf = async (one: CaseState) => authorWords(await readJson(join(state.recompose_dir, 'items', `${one.recompose.index}.json`)).catch(() => null));
  const siblings: SiblingPlan[] = [];
  for (const other of state.cases) {
    // A carried plan that passed and waits for its audit is as good a model as before: the writers go first, so none of them would see one otherwise.
    if (other === c || (other.stage !== 'ready' && !(other.stage === 'auditing' && other.device_passed === true))) continue;
    const path = join('cases', other.k, 'plan', `${other.plan.index}.json`);
    try { const plan: unknown = JSON.parse((await text(path)) ?? 'null'); siblings.push({ path: provedFile(other), lines: planCommandLines(plan), checked: planCheckedLines(plan), author: await authorOf(other), devicePassed: other.device_passed === true }); } catch { }
  }
  const chosen = chooseSiblings(needed, siblings, { commands: own, author: await authorOf(c) });
  for (const other of state.cases) if (chosen.some(({ path }) => path === provedFile(other))) await showProved(other);
  return [origin, siblingNote(chosen)].filter(Boolean).join('\n') || undefined;
}
const noteFor = (c: CaseState, note?: string) => {
  const failed = note ?? c.carry ?? '';
  delete c.carry;
  const decision = c.decision ? (/^(?:(?:模型|用户|使用者)决定[：:]|(?:Model|User) decision:\s*)/.test(c.decision) ? c.decision : `Rework basis: ${c.decision}`) : '';
  return [decision, failed].filter(Boolean).join('; ') || undefined;
};
const runIndex = (c: CaseState) => c.run_index ?? c.plan.index;
/** The kinds of checks that a plan can name and the executor of a run does not have. None where the run does not say what its executor does. */
const lackedChecks = async (planDir: string): Promise<string[]> => (await checksOfRun(planDir))?.lacks ?? [];
/** reason: what was said, in the words of whoever said it. kind: what the people who read the delivery are told of it (stop-words.ts). */
function stop(c: CaseState, reason: string, kind?: StopKind) {
  c.stage = 'stopped'; c.stopped = reason; delete c.pending; delete c.hub_away;
  if (kind === undefined) delete c.stop_kind; else c.stop_kind = kind;
}
/**
 * Whether a check came to no answer. All that it has against a plan or a record stands in its report, so where it ended with an error and left none the program itself failed: it was not started, was ended early, or could not read the folder of the run.
 * Until 3.52.0 such a failure went to the writers as a refusal of the plan, and after three rounds the report said that no model had found a solution.
 */
const notMade = (run: ToolRun): boolean => run.code !== 0 && !/\{\s*"(?:mode|ok)"\s*:/.test(run.stdout);
/** The same of the check against the command tree, which prints no report: what it has against a plan is a call with something wrong in it, and any other error is one of its own. */
const treeNotMade = (run: ToolRun): boolean => run.code !== 0 && run.code !== SYSEXITS.EX_DATAERR;
/** The answer of a check, asked for a second time where the first brought none. */
const checkedTwice = async (check: () => Promise<ToolRun>, failed = notMade): Promise<ToolRun> => { const first = await check(); return failed(first) ? check() : first; };
/** The case waits with its plan. */
const checkUnmade = (c: CaseState, run: ToolRun): null => { stop(c, `检查工具没有给出结果：${words(run) || '没有输出'}`, 'check_unmade'); return null; };
/** The problems that the check of a plan or of a record found: its answer is JSON. */
const problemsOf = (run: ToolRun): Record<string, unknown>[] => {
  try { const said: unknown = JSON.parse(run.stdout.slice(run.stdout.indexOf('{'))); return isRecord(said) && Array.isArray(said.problems) ? said.problems.filter(isRecord) : []; } catch { return []; }
};
const PROBLEM_CHARS = 1_300;
/** The same in words, each problem whole and as many as there is room for. Cut to the room of a task, the answer itself ended before them. */
function problemsInWords(run: ToolRun): string | undefined {
  // The check of a record says in its message where the fault is in the file (at). A pointer into the record that the tool builds from the file is a place that the recomposer does not see.
  const place = ({ at, pointer, file }: Record<string, unknown>): unknown => (at !== undefined || /^\/(?:slots\/)?record\b/.test(String(pointer ?? '')) ? '' : pointer ?? file);
  const rows = problemsOf(run).map((row) => [place(row), row.message].filter(Boolean).join(': ').replace(/[.\s]+$/, '')).map((row) => (row.length > PROBLEM_CHARS ? `${row.slice(0, PROBLEM_CHARS)}… [${row.length - PROBLEM_CHARS} more characters]` : row));
  let room = PROBLEM_CHARS;
  const told = rows.filter((row, n) => (room -= row.length) >= 0 || n === 0);
  return rows.length ? [...told, ...(told.length < rows.length ? [`${rows.length - told.length} more, which the check names`] : [])].join('; ') : undefined;
}
/** The same for the model that changes the file. The tools that a model runs itself say everything in English. */
const toldModel = (run: ToolRun): string => (run.english ?? problemsInWords(run) ?? words(run)).slice(0, NOTE_CHARS);
// The tools of this pack say an outage in their exit class (SYSEXITS). submit-records of the recomposition pack exits 1
// for every failure: its failure line, the first thing on its standard error, is the only place that says the Hub is down. A report, a plan or a case title that says
// the same words is no outage of a service, and the same holds for a refusal that quotes them.
export const unavailable = (run: ToolRun) => {
  if (run.code === 0) return false;
  return run.code === SYSEXITS.EX_UNAVAILABLE || /^暂时不可用：/u.test(run.stderr.trim());
};
const sha256File = async (path: string) => createHash('sha256').update(await readFile(path)).digest('hex');
// The program's command tree check stands alone and the scenario audit goes to the blind auditor; every case says so in its
// review notes, which collect hands to the final report.
const MODEL_JUDGE_NOTE = '命令写法由程序检查，自动化用例有没有测到作者要测的内容由通用大模型审核，没有经过人工确认';
function noteOnce(c: CaseState, note: string): void { if (!c.review?.includes(note)) (c.review ??= []).push(note); }
function unsettledCommands(verified: ToolRun): number {
  try { const value: unknown = JSON.parse(verified.stdout); return isRecord(value) && typeof value.undecided === 'number' ? value.undecided : 0; } catch { return 0; }
}
// The check passes a plan it looked at no command of (skipped, or without a device command) and says so.
function noCommandChecked(verified: ToolRun): { skipped: boolean } | null {
  try { const value: unknown = JSON.parse(verified.stdout); return isRecord(value) && value.steps === 0 ? { skipped: value.plans === 0 } : null; } catch { return null; }
}
const KEY_PLACEHOLDER = /^%[A-Z][A-Z0-9_]*%$/;
/** The Hub token of a command. The client leaves the placeholder as it is where it holds no token. */
function hubToken(line: string | undefined): string {
  if (!line || KEY_PLACEHOLDER.test(line)) throw new ExitFailure('permission_denied', '缺 Hub 令牌（HUB_TOKEN）', '配置客户端密钥 HUB_TOKEN 后重试', { exitCode: SYSEXITS.EX_CONFIG, failure: { kind: 'key_missing', key: 'HUB_TOKEN' } });
  return line;
}
/**
 * One judge is left, the model (the owner, 2026-12-25). A compile that Plumb or Jev judged goes on with it: the state says so from here on, and the answer of the command that found it so tells the user.
 */
function judgedByModel(state: PipelineState): PipelineState {
  if (state.judge !== 'model') { state.judge_was = (state.judge as string | undefined) === 'jev' ? 'Jev' : 'Plumb'; state.judge = 'model'; }
  return state;
}
/** The plan of a case in a note for people: which of its writers' it is, or the one an earlier pack had and this one took along, also where a writer has had that and did not change it (outputs_told). */
const planName = (c: CaseState): string => (c.attempts.write && !c.outputs_told ? `第 ${c.attempts.write} 版自动化用例` : '沿用的自动化用例');
// submit-records prints only the start of the Hub's answer and names the file that holds all of it.
export async function hubAnswer(sent: ToolRun, handIn: NonNullable<CaseState['hand_in']>): Promise<Record<string, unknown> | null> {
  const named = /全文在 (.+?\.txt)/.exec(sent.stdout);
  const path = named?.[1], name = path === undefined ? undefined : basename(path);
  if (path !== undefined && name !== undefined && path === join(handIn.directory, name) && /^answer-\d+-\d+\.txt$/.test(name) &&
    !handIn.answers_before.includes(name) && existsSync(path)) {
    const whole = await readReceipt(path);
    if (whole) return whole;
  }
  return envelopeOf(sent.stdout, { marked: true });
}

export function onlyUnknown(run: ToolRun): boolean {
  for (const text of [run.stdout, run.stderr]) {
    const start = text.indexOf('{"ok"');
    if (start < 0) continue;
    try {
      const value = JSON.parse(text.slice(start, text.lastIndexOf('}') + 1));
      const problems = isRecord(value) && Array.isArray(value.problems) ? value.problems.filter(isRecord) : [];
      return problems.length > 0 && problems.every((p) => p.verdict === 'inconc');
    } catch { return false; }
  }
  return false;
}

const openFileOf = (state: PipelineState) => state.open ?? 'open-compile.json';
/** The batch whose recomposition run the case is handed in to: its own from the second batch on, otherwise the first (the run the compile was opened with). Where one run has the records of all, it is that one for every case. */
const handInBatch = (state: Pick<PipelineState, 'recomposed_together'>, c: CaseState) => (state.recomposed_together === undefined && c.batch !== undefined && c.batch >= 2 ? c.batch : 1);
/** The runs of the case's batch when the batch has runs of its own and they are open; null for the first batch and for a compile of one batch. */
const batchRunsOf = (state: PipelineState, c: CaseState): BatchRuns | null => (handInBatch(state, c) === 1 ? null : readBatchRuns(openFileOf(state)).get(handInBatch(state, c)) ?? null);
const submitDir = (state: PipelineState, c?: CaseState) => `${state.records_dir.replace(/\/+$/, '')}-submit${c !== undefined && handInBatch(state, c) > 1 ? `-b${handInBatch(state, c)}` : ''}`;
// The records the Hub held satisfied, kept as the bytes it judged: a late recomposer may rewrite records/<index>.json.
const acceptedDir = (state: PipelineState) => `${state.records_dir.replace(/\/+$/, '')}-accepted`;
const recordAccepted = (c: CaseState) => c.record_accepted ?? (c.stage === 'accepted' || c.stage === 'writing' || c.stage === 'ready' || (c.stage === 'stopped' && c.attempts.write > 0));
const answerNames = async (directory: string): Promise<string[]> => (await readdir(directory).catch(() => [] as string[])).filter(name => /^answer-\d+-\d+\.txt$/.test(name)).sort();
async function readReceipt(path: string): Promise<Record<string, unknown> | null> {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.nlink !== 1) return null;
    return envelopeOf(await readFile(path, 'utf8'), { marked: true });
  } catch { return null; }
}


async function submittedRecord(state: PipelineState, c: CaseState): Promise<{ file: string; bytes: Buffer } | null> {
  const handIn = c.hand_in;
  const base = submitDir(state, c), run = batchRunsOf(state, c)?.recompose_run ?? state.recompose_run;
  if (!handIn || handIn.run !== run || !/^[a-f0-9]{64}$/.test(handIn.sha256) || !Array.isArray(handIn.answers_before) ||
    (handIn.directory !== base && !(dirname(handIn.directory) === base && /^submission-\d+$/.test(basename(handIn.directory))))) return null;
  const file = join(handIn.directory, `${c.recompose.index}.json`);
  try {
    const location = resolveInsideCwd(resolveCwdRoots(), file, '--state');
    if (location.lexical !== location.canonical) return null;
  } catch { return null; }
  const bytes = await readSubmittedFileBytes(file, 'file').catch(() => null);
  return bytes && digestOf(bytes) === handIn.sha256 ? { file, bytes } : null;
}

async function keepAccepted(state: PipelineState, c: CaseState, bytes: Buffer): Promise<boolean> {
  const kept = join(acceptedDir(state), `${c.recompose.index}.json`);
  if (existsSync(kept)) {
    const previous = await readSubmittedFileBytes(kept, 'file').catch(() => null);
    return previous !== null && previous.equals(bytes);
  }
  await mkdir(acceptedDir(state), { recursive: true });
  await createFile(kept, bytes);
  return true;
}

function responseMatchesRun(answer: Record<string, unknown> | null, run: string): boolean {
  return answer !== null && (!isRecord(answer.result) || answer.result.run === undefined || answer.result.run === run);
}

async function acceptRecomposition(state: PipelineState, c: CaseState): Promise<boolean> {
  const submitted = await submittedRecord(state, c);
  if (!submitted || await incompatibleScope(state, c, submitted.file) || !(await keepAccepted(state, c, submitted.bytes))) return false;
  c.stage = 'accepted'; c.record_accepted = true;
  delete c.pending; delete c.stopped; delete c.stop_kind; delete c.carry; delete c.hand_in; delete c.record_asked; delete c.taken_up;
  return true;
}

/** Opens the runs of the case's batch when the batch has runs of its own and they are not open yet; the tool's failure, or null. */
async function openBatchOf(state: PipelineState, c: CaseState, g: Gates): Promise<ToolRun | null> {
  if (handInBatch(state, c) === 1 || batchRunsOf(state, c) !== null) return null;
  // The plan run leaves out the cases that wait for a ruling. Their records go along, for the ruling to find them in the run of their batch.
  const also = state.cases.filter((row) => row.after_record?.waits !== undefined && row.batch === c.batch).map((row) => row.autoid);
  const opened = await g.run('case-compile', 'open-batch.ts', ['--hub', g.hub, '--open', openFileOf(state), '--batch', String(c.batch), ...(also.length ? ['--also', also.join(',')] : [])], `${g.token}\n`);
  return opened.code === 0 && batchRunsOf(state, c) !== null ? null : opened;
}

const deferredFile = (state: PipelineState, c: CaseState) => join(submitDir(state), 'deferred', `${c.recompose.index}.json`);

/**
 * One hand-in of the checked records of one batch. As long as an earlier hand-in has no verified response, its
 * directory and the bytes submitted from it are kept apart from later hand-ins of independent cases.
 */
async function submitCases(state: PipelineState, cases: ReadonlyMap<CaseState, Buffer>, again: ReadonlySet<CaseState>, g: Gates): Promise<ToolRun> {
  const first = cases.keys().next().value!;
  const own = batchRunsOf(state, first);
  if (handInBatch(state, first) > 1 && own === null) throw new Error(`batch ${handInBatch(state, first)} has no runs of its own yet (open-batch.ts opens them before a case of the batch is handed in)`);
  const base = submitDir(state, first), run = own?.recompose_run ?? state.recompose_run, together = (row: CaseState) => handInBatch(state, row) === handInBatch(state, first);
  // A receipt that arrived before this submission can safely be carried with its admitted bytes.
  await promoteAccepted(state, g, cases);
  for (const row of state.cases) {
    if (!cases.has(row) && together(row) && row.stage === 'stopped' && row.hand_in) row.hand_in.later_hand_in = true;
  }
  let dir = base;
  if (state.cases.some(row => !cases.has(row) && together(row) && row.stage === 'stopped' && !recordAccepted(row))) {
    let n = 1;
    while (existsSync(join(base, `submission-${n}`))) n++;
    dir = join(base, `submission-${n}`);
  }
  await mkdir(dir, { recursive: true });
  for (const n of await readdir(dir)) if (n.endsWith('.json')) await rm(join(dir, n));
  const answersBefore = await answerNames(dir);
  for (const row of state.cases) {
    if (cases.has(row) || !recordAccepted(row) || !together(row)) continue;
    const name = `${row.recompose.index}.json`, kept = join(acceptedDir(state), name);
    const from = existsSync(kept) ? kept : join(state.records_dir, name);
    if (existsSync(from)) await copyFile(from, join(dir, name));
  }
  for (const [c, bytes] of cases) {
    await writeFile(join(dir, `${c.recompose.index}.json`), bytes, { flag: 'wx', mode: 0o600 });
    c.hand_in = { run, directory: dir, sha256: digestOf(bytes), answers_before: answersBefore, later_hand_in: false, ...(again.has(c) ? { again: true as const } : {}) };
  }
  // Persist the hand-in only once its exact input bytes are stored and before the tool is called.
  await g.save?.();
  return g.run('recompose', 'submit-records.ts', ['--hub', g.hub, '--run', run, '--model', state.model, '--records', dir, '--partial', 'yes'], `${g.token}\n`);
}

function refreshCase(state: PipelineState, c: CaseState, g: Pick<Gates, 'run'> & Partial<Gates>): Promise<ToolRun> {
  const own = batchRunsOf(state, c);
  return g.run('case-compile', 'refresh-late.ts', ['--hub', g.hub!, '--run', state.plan_run, '--dir', state.plan_dir, ...(own ? ['--from', own.late_run] : []), '--item', c.plan.item, '--index', runIndex(c)], `${g.token}\n`);
}

/** A later submission may have omitted this item. Historical acceptance alone cannot establish its current late input. */
async function verifyRecoveredBinding(state: PipelineState, c: CaseState, answer: Record<string, unknown>, g: Gates): Promise<string | null> {
  const handIn = c.hand_in!, receipt = answer.record;
  if (typeof receipt !== 'string' || !/^rec:[a-f0-9]{64}$/.test(receipt)) return '已保存回执没有受理结果引用';
  if (!g.hub || !g.token) return '无法读取当前晚绑定';
  // Do not allow a cached brief to stand in for a fresh binding; preserve its old bytes.
  const brief = join(state.plan_dir, 'briefs', `${runIndex(c)}.md`);
  const record = join(state.plan_dir, 'records', `${runIndex(c)}.json`);
  if (!/^\d+$/.test(runIndex(c))) return '编写简报序号无效';
  const archives = new Map<string, string>();
  for (const file of [brief, record]) {
    const location = resolveInsideCwd(resolveCwdRoots(), file, '--state');
    if (location.lexical !== location.canonical) return '编写简报或重组记录经过符号链接';
    const info = await lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (!info) continue;
    if (!info.isFile() || info.nlink !== 1) return '编写简报或重组记录不是独立的普通文件';
    const archive = `${file}.before-late-check-${Date.now()}`;
    if (existsSync(archive)) return '原编写简报或重组记录的归档文件已经存在';
    archives.set(file, archive);
  }
  for (const [file, archive] of archives) await rename(file, archive);
  const refreshed = await refreshCase(state, c, g);
  if (refreshed.code !== 0) return words(refreshed);
  let current: unknown;
  try { current = JSON.parse(refreshed.stdout); } catch { return '晚绑定导出没有机器可读部分'; }
  const late = readLateFile(state.plan_dir, state.plan_run);
  if (!isRecord(current) || current.run !== state.plan_run || typeof current.resolved_at !== 'string' || current.resolved_at !== late?.resolved_at) return '没有取得本次晚绑定导出';
  const proof = overlayOf(late, c.plan.item)?.recomposition;
  if (!isRecord(proof) || proof.run !== handIn.run || proof.receipt !== receipt ||
    !late?.late.inputs.some(row => row.slot === 'recomposition_result' && row.run === handIn.run && row.reference === receipt) ||
    !isRecord(proof.record) || !isRecord(proof.record.test_case_identifier) || proof.record.test_case_identifier.id !== c.autoid ||
    proof.record_sha256 !== recordSha256(proof.record)) return '当前晚绑定没有这条已受理的重组记录';
  // The freshly generated brief must exist and hold the same record that the live binding exposes.
  const generated = await readJson(record).catch(() => null);
  if (!existsSync(brief) || !isRecord(generated) || generated.record_sha256 !== proof.record_sha256 ||
    generated.receipt !== receipt || !isRecord(generated.record) || recordSha256(generated.record) !== proof.record_sha256)
    return '没有生成与当前晚绑定一致的编写简报';
  return null;
}

async function promoteAccepted(state: PipelineState, g: Gates, sending?: ReadonlyMap<CaseState, Buffer>): Promise<void> {
  for (const c of state.cases) {
    if (sending?.has(c) || c.stage !== 'stopped' && !handInCut(c) || recordAccepted(c) || !c.hand_in) continue;
    const handIn = c.hand_in;
    if (handIn.late_checked || !(await submittedRecord(state, c))) continue;
    for (const name of (await answerNames(handIn.directory)).filter(name => !handIn.answers_before.includes(name)).reverse()) {
      const answer = await readReceipt(join(handIn.directory, name));
      if (!answer || !responseMatchesRun(answer, handIn.run) || !recordStatus(answer, c.recompose.item).satisfied) continue;
      if (handIn.later_hand_in !== false) {
        // A saved state without this field also cannot prove that no later submission occurred.
        handIn.late_checked = true;
        await g.save?.();
        let problem: string | null, away = false;
        const asking: Gates = { ...g, run: async (...call) => { const ran = await g.run(...call); away ||= unavailable(ran); return ran; } };
        try { problem = await verifyRecoveredBinding(state, c, answer, asking); }
        catch (error) { problem = error instanceof Error ? error.message : String(error); }
        // A Hub that is only not to be reached has said nothing of the record. The case waits as it did, and a later command asks again. The others of this one would find the Hub no more than it did.
        if (away) { delete handIn.late_checked; await g.save?.(); return; }
        if (problem !== null) {
          stopRecomposition(c, `Hub 曾受理这条用例的重组记录，当前晚绑定未核实：${problem}`, 'The Hub accepted a record of this case earlier, and it could not be shown that the plan run has it now', 'record_unverified');
          break;
        }
      }
      if (!(await acceptRecomposition(state, c))) stopRecomposition(c, 'Hub 已返回受理，但本次送交记录的原稿无法核实', NOT_AS_SENT, 'record_unverified');
      break;
    }
  }
}

/** The scope that the accepted record of a case gives, or that of a draft, and the configuration of the environment. Undefined where the author declared the scope himself, and where the record gives none. */
async function scopeAsked(state: Pick<PipelineState, 'plan_dir' | 'plan_run'>, c: Pick<CaseState, 'plan'>, draft?: string): Promise<{ record: Record<string, unknown>; contract: RuntimeContract; profile: RuntimeProfile } | undefined> {
  const file = join(state.plan_dir, 'run.json');
  if (!existsSync(file)) return;
  const run = await readJson(file);
  if (!isRecord(run) || run.run !== state.plan_run || !Array.isArray(run.items)) return;
  const item = run.items.find((i: unknown) => isRecord(i) && i.id === c.plan.item);
  if (!isRecord(item) || fieldsOf(item).execution_context !== undefined) return;
  const record = draft ? await readJson(draft).catch(() => null) : recompositionRecordOf(item, readLateFile(state.plan_dir, state.plan_run));
  if (!isRecord(record) || (record.execution_context === undefined && record.execution_parts === undefined)) return;
  const cfg = frozenConfig(run, await loadRunObjects(state.plan_dir, run));
  return cfg?.valid ? { record, contract: cfg.contract, profile: cfg.profile } : undefined;
}
async function incompatibleScope(state: PipelineState, c: CaseState, draft?: string): Promise<UnmatchedClaimDetail | undefined> {
  const asked = await scopeAsked(state, c, draft);
  return asked && unmatchedClaimDetail(asked.record, asked.profile.execution_contexts);
}
/** Whether no plan of the case can pass because the environment has no call for its scope. That is no fault of a writer, and none is sent again for it. */
export async function outOfReach(state: Pick<PipelineState, 'plan_dir' | 'plan_run'>, c: Pick<CaseState, 'plan'>): Promise<boolean> {
  const asked = await scopeAsked(state, c);
  return asked !== undefined && scopeWithoutCall(asked.record, asked.contract, asked.profile);
}

export function onlyMissingSession(result: ToolRun): boolean {
  let value: unknown;
  try { value = JSON.parse(result.stdout); } catch { return false; }
  return result.code !== 0 && isRecord(value) && value.mode === 'plan' && value.ok === false &&
    Array.isArray(value.problems) && value.problems.length > 0 && value.problems.every(p => isRecord(p) &&
      p.document === 'profile' && p.pointer === '/execution_contexts' && p.verdict === 'inconc' && p.code === 'missing_input');
}

/** What people are told of a record that the Hub gave no answer for. */
const NOT_CONFIRMED = 'Hub 尚未确认收到这一条的重组记录';
/** What a recomposer is told where the Hub gave no answer for its record. */
const UNANSWERED = 'The Hub has not confirmed that it received the record of this case, so the record is not judged';
const NOT_AS_SENT = 'The Hub accepted a record of this case, and the file that was handed in can no longer be compared with it';
/** The lines submit-records puts around the words of the Hub: how much it handed in, and which file holds the answer. */
const HAND_IN_REPORT = /^Submitted \d+ recomposed records? to Hub$|(?:^|; )全文在 .+\.txt(?: \(read in chunks\))?$/;
/** Why nothing is known of a hand-in, for people: what the tool failed with, or the words of the Hub where its answer has no machine-readable part. */
function whyUnanswered(sent: ToolRun, answer: Record<string, unknown> | null): string {
  if (answer !== null) return '它的答复里没有这次提交的结果';
  return words({ ...sent, stdout: sent.stdout.split(/\r?\n/).filter((line) => !HAND_IN_REPORT.test(line)).join('\n') }) || '没有输出';
}
function stopRecomposition(c: CaseState, reason: string, forModel: string, kind: StopKind = 'record_refused'): null {
  c.record_accepted = false;
  stop(c, reason, kind);
  c.carry = forModel.slice(0, NOTE_CHARS);
  return null;
}

/**
 * Hands in the records of cases of one batch together and settles each of them by what the Hub answered for it. Returns the cases whose records were only refused
 * along with another: they wait for a hand-in without it.
 */
async function submitRecomposed(state: PipelineState, cases: ReadonlyMap<CaseState, Buffer>, g: Gates, actions: Action[], local?: string): Promise<CaseState[]> {
  // A record the compile had already, taken along to a new recomposition run, is handed in again where the Hub gave no answer: it is finished work, and the same bytes
  // are the same record. The case waits with it for the next command. A record made just now stops its case, as its receipt is not known.
  const uncertainties = new Map(Array.from(cases.keys(), c => [c, c.deferred_record?.local ?? local] as const)), before = new Set([...cases.keys()].filter((c) => c.deferred_record?.again));
  const noAnswer = (c: CaseState, reason: string): void => {
    if (!c.after_record?.taken) { stopRecomposition(c, reason, UNANSWERED, 'record_unanswered'); return; }
    const uncertain = uncertainties.get(c);
    c.stage = 'recomposing'; c.record_accepted = false; c.after_record.unanswered = reason.slice(0, NOTE_CHARS);
    c.deferred_record = { sha256: digestOf(cases.get(c)!), ...(uncertain ? { local: uncertain } : {}), again: true };
    delete c.stopped; delete c.stop_kind; delete c.carry; delete c.hand_in;
  };
  // The Hub knows the record and came to no judgement of it. It goes in once more with the next hand-in, and after that its case waits with it.
  const notJudged = (c: CaseState, status: ReturnType<typeof recordStatus>): void => {
    const uncertain = uncertainties.get(c), asked = c.record_asked;
    delete c.hand_in; delete c.record_asked; delete c.after_record?.unanswered;
    if (asked) { stopRecomposition(c, (status.said || status.seen).slice(0, NOTE_CHARS), `The Hub gave no judgement of the record: ${status.english}`, 'record_unjudged'); return; }
    c.record_asked = true;
    c.stage = 'recomposing'; c.deferred_record = { sha256: digestOf(cases.get(c)!), ...(uncertain ? { local: uncertain } : {}), again: true };
    delete c.stopped; delete c.stop_kind; delete c.carry;
  };
  const unopened = await openBatchOf(state, cases.keys().next().value!, g);
  if (unopened !== null) {
    for (const c of cases.keys()) {
      delete c.deferred_record;
      noAnswer(c, `第 ${c.batch} 份的用例重组运行和脚本编写运行没有开成：${words(unopened) || '没有输出'}`);
    }
    return [];
  }
  // The state that is kept while the Hub has the records says that they are there. Where the command ends before the answer, that is all that is known, and the next launch asks again (handInAgain). Until 3.43.2 it said that these cases had
  // stopped: on 2026-12-24 the 24 cases of a hand-in stood so at the start after a stop, and had not stopped.
  for (const c of cases.keys()) {
    delete c.deferred_record; delete c.stopped; delete c.stop_kind;
    c.stage = 'recomposing'; c.record_accepted = false;
  }
  let sent: ToolRun;
  try { sent = await submitCases(state, cases, before, g); } catch (error) {
    for (const c of cases.keys()) noAnswer(c, error instanceof Error ? error.message : String(error));
    return [];
  }
  if (unavailable(sent)) {
    for (const c of cases.keys()) noAnswer(c, `${NOT_CONFIRMED}：${whyUnanswered(sent, null)}`);
    return [];
  }
  const handIn = cases.keys().next().value!.hand_in!;
  const answer = await hubAnswer(sent, handIn), blamed = refusedFor(answer, [...cases.keys()].map((c) => c.recompose.item)), again: CaseState[] = [];
  for (const c of cases.keys()) {
    const uncertain = uncertainties.get(c);
    const bound = responseMatchesRun(answer, c.hand_in!.run);
    if (bound && blamed.size > 0 && !blamed.has(c.recompose.item)) {
      c.stage = 'recomposing'; c.deferred_record = { sha256: digestOf(cases.get(c)!), ...(uncertain ? { local: uncertain } : {}) };
      delete c.stopped; delete c.stop_kind; delete c.carry; delete c.hand_in; delete c.after_record?.unanswered;
      again.push(c);
      continue;
    }
    const status = recordStatus(bound ? answer : null, c.recompose.item);
    if (!status.satisfied) {
      if (bound && !status.judged) notJudged(c, status);
      else if (bound) {
        delete c.hand_in; delete c.record_asked;
        stopRecomposition(c, `Hub 检查这一条没有通过：${status.seen}${uncertain ? '；本地检查另有读不到的引用' : ''}`, `Hub check failed: ${status.english}${uncertain ? `; local check also found unreadable refs: ${uncertain}` : ''}`);
      } else noAnswer(c, `${NOT_CONFIRMED}：${whyUnanswered(sent, answer)}`);
      continue;
    }
    if (!(await acceptRecomposition(state, c))) stopRecomposition(c, 'Hub 已返回受理，但本次送交记录的原稿无法核实', NOT_AS_SENT, 'record_unverified');
  }
  return again;
}

/**
 * A recomposer that has ended is handed in now (defer false), or only checked and its bytes kept (defer true) until the others that ended are handed in with it:
 * one hand-in for the records of a batch instead of one for each case. The bytes the check saw are the bytes handed in; the file may be rewritten meanwhile.
 */
async function recomposeEnded(state: PipelineState, c: CaseState, g: Gates, finished: boolean, defer = false): Promise<Action | null> {
  const record = join(state.records_dir, `${c.recompose.index}.json`);
  if (!existsSync(record)) return finished ? stopRecomposition(c, `没有写出 ${record}`, `Did not write ${record}`, 'record_missing') : null;
  const file = deferredFile(state, c);
  let snapshot: Buffer;
  try { snapshot = await readSubmittedFileBytes(record, 'file'); }
  catch (error) { if (!(error instanceof CallFailure)) throw error; return stopRecomposition(c, `重组后的用例没有通过本地检查：${error.fact}`, `Local recomposition check failed: ${englishFact(error)}`); }
  await mkdir(dirname(file), { recursive: true });
  await rm(file, { force: true });
  await writeFile(file, snapshot, { flag: 'wx', mode: 0o600 });
  // One that was taken along was accepted before, and need not have what a new record has to have since. Only this program knows which it is.
  const checked = await checkedTwice(() => g.run('recompose', 'check-record.ts', ['--file', file, '--run', state.recompose_dir, ...(takenAlong(c) ? [] : ['--new', 'yes'])]));
  // No record is made again because its check did not run, neither a new one nor one that was taken along: the Hub checks it, as it does every record.
  const unmade = notMade(checked);
  if (checked.code !== 0 && !unmade && !onlyUnknown(checked)) return stopRecomposition(c, words(checked), `Local recomposition check failed: ${toldModel(checked)}`);
  const local = checked.code !== 0 && !unmade ? toldModel(checked) : undefined;
  const checkedBytes = await readSubmittedFileBytes(file, 'file').catch(() => null);
  if (!checkedBytes?.equals(snapshot)) return stopRecomposition(c, `${file} 不再是本地检查时的那份文件`, `${file} is no longer the file the local check read`);
  if (!recordAccepted(c)) {
    const detail = await incompatibleScope(state, c, file);
    if (detail) return stopRecomposition(c, formatUnmatchedClaim(detail), formatUnmatchedClaim(detail), 'no_session');
  }
  // A file valid for another case of the run must not stand in for this case's record, or it displaces that case's own record in the hand-in.
  let item: unknown;
  try { item = (JSON.parse(snapshot.toString('utf8')) as { item?: unknown } | null)?.item; } catch { return stopRecomposition(c, `${record} 不是合法的 JSON`, `${record} is not valid JSON`); }
  if (item !== undefined && item !== c.recompose.item) return stopRecomposition(c, `${record} 的 item 收到 ${String(item)}，应为 ${c.recompose.item}`, `item in ${record} is ${String(item)}, expected ${c.recompose.item}`);
  // A record without the form has its whole hand-in refused before the Hub is asked, so one that was not checked goes in at once and by itself. One that was taken along waits for the others all the same: a hand-in
  // saves the state, and that has to wait until each of them has been looked at (takeRecordsAlong). It can be without the form too, as a newer pack may refuse what an older one took. Then its hand-in gets no answer, and it is checked again before the next one (handInAgain).
  if (defer && (!unmade || takenAlong(c))) { c.deferred_record = { sha256: digestOf(snapshot), ...(local ? { local } : {}) }; return null; }
  const actions: Action[] = [];
  await submitRecomposed(state, new Map([[c, snapshot]]), g, actions, local);
  return actions[0] ?? null;
}

/** Whose record a renewal took along: `resume` goes on with it. `leave` keeps it out of the commands that say what became of a subagent. */
const takenAlong = (c: CaseState): boolean => c.after_record?.taken === true;
const none = (): boolean => false;
/** Hands in what `next --defer yes` kept, one hand-in for each batch; a file that no longer has the checked bytes stops its case. */
async function flushRecomposed(state: PipelineState, g: Gates, actions: Action[], leave: (c: CaseState) => boolean = none): Promise<void> {
  const batches = new Map<number, Map<CaseState, Buffer>>();
  for (const c of state.cases) {
    if (c.stage !== 'recomposing' || !c.deferred_record || leave(c)) continue;
    // Earlier versions kept both fields after a failed hand-in. The frozen record stays available,
    // but pending is evidence that the call already happened.
    if (c.pending) { delete c.deferred_record; stopRecomposition(c, c.pending, UNANSWERED, 'record_unanswered'); continue; }
    const file = deferredFile(state, c), bytes = await readSubmittedFileBytes(file, 'file').catch(() => null);
    if (bytes && digestOf(bytes) === c.deferred_record.sha256) {
      if (!batches.has(handInBatch(state, c))) batches.set(handInBatch(state, c), new Map());
      batches.get(handInBatch(state, c))!.set(c, bytes);
      continue;
    }
    delete c.deferred_record;
    stopRecomposition(c, `${file} 不再是本地检查时的那份文件`, `${file} is no longer the file the local check read`);
  }
  const waiting = [...batches.values()];
  for (let frozen = waiting.shift(); frozen !== undefined; frozen = waiting.shift()) {
    // A restart on either side of the Hub call finds the kept bytes, or what the Hub answered for each of them.
    await g.save?.();
    const again = await submitRecomposed(state, frozen, g, actions), bytes = frozen;
    await g.save?.();
    if (timeUp(g)) break;
    if (again.length) waiting.unshift(new Map(again.map((c) => [c, bytes.get(c)!])));
  }
}

async function toWriter(state: PipelineState, c: CaseState, g: Pick<Gates, 'run'> & Partial<Gates>): Promise<Action | null> {
  // Whoever writes a new plan ends the runs of the one before it.
  delete c.hub_away; delete c.again;
  if (!existsSync(join(state.plan_dir, 'briefs', `${runIndex(c)}.md`))) {
    c.stage = 'accepted';
    if (!g.hub || !g.token) return null;
    const refreshed = await refreshCase(state, c, g);
    // A Hub that is only not to be reached has said nothing of the case.
    if (unavailable(refreshed)) { c.hub_away = (words(refreshed) || '没有输出').slice(0, NOTE_CHARS); return null; }
    if (refreshed.code !== 0 || !existsSync(join(state.plan_dir, 'briefs', `${runIndex(c)}.md`))) { stop(c, `重组已被 Hub 受理，但脚本编写运行刷新不到这一条：${words(refreshed) || '没有写出编写简报'}`, 'task_not_made'); return null; }
  }
  return dispatchWrite(state, c, g);
}

/**
 * What the self-check may say of a plan that has passed on the device as it is: a command without an end of its own has been seen to end, a line its shell might not take has been seen to run, and a script has been seen to do its work with a name that its package seems not to have.
 */
const PROVED_ON_DEVICE: ReadonlySet<string> = new Set(['script_name_missing', 'host_command_open', 'host_history_reference']);
function onlyProved(run: ToolRun): boolean {
  const problems = problemsOf(run);
  return problems.length > 0 && problems.every((row) => PROVED_ON_DEVICE.has(String(row.code)));
}

/**
 * One more writer in a round for a case whose writer handed back and left no plan the checks take. It gets the reason, which is new to it, and the file as it was left, so this
 * repeats no failed task (decision 388). In a round of 29 writers two ended this way, and their cases left the compile with rounds to spare; three of the cases
 * lost like that earlier passed on the device later. False when the round has had its second writer: then the case stops. `refused`: what the checks said of a new
 * plan. Without it nothing new was left, and the next writer is told that (left_nothing) and what the one before it was told.
 */
function writeAgain(c: CaseState, forPeople: string, refused?: string): boolean {
  const round = c.prior?.length ?? 0;
  if (c.write_again === round) return false;
  c.write_again = round;
  (c.review ??= []).push(`第 ${c.attempts.write} 版自动化用例没有写成，带着原因又写了一次（${forPeople.slice(0, 300)}）`);
  c.stage = 'accepted'; delete c.pending;
  if (refused !== undefined) c.carry = sentBackBy(refused);
  return true;
}
const sentBackBy = (refused: string): string => `The checks sent back the plan that is in the plan file: change what they name and keep the rest. ${refused}`.slice(0, NOTE_CHARS);

/** What the self-check found in the outputs of earlier runs that speaks against a plan it takes. */
function pastOutputs(run: ToolRun, field: 'past_outputs' | 'refused_before' | 'refused_places' | 'absent_seen' | 'turned_networks' | 'read_again' = 'past_outputs'): string[] {
  try { const said: unknown = JSON.parse(run.stdout.slice(run.stdout.indexOf('{'))), lines = isRecord(said) ? said[field] : undefined; return Array.isArray(lines) ? lines.filter((line): line is string => typeof line === 'string') : []; }
  catch { return []; }
}
/** What earlier runs say of a finished plan, for the writer that it goes to first. */
const saidFirst = (first: string, facts: readonly string[]): string => `${first} ${facts.map((fact) => (fact.endsWith('.') ? fact : `${fact}.`)).join(' ')} The plan may be handed in as it is, or it may be changed.`;
const FINISHED_PLAN = 'The plan in the plan file is finished and waits for the devices. The runs of other cases that have come back say this of its commands:';
/** What the runs say of the commands of these finished plans, by the case; null where that cannot be had. */
async function refusedIn(state: PipelineState, plans: readonly CaseState[], g: Pick<Gates, 'run'>): Promise<Map<string, RefusedFact[]> | null> {
  const asked = await g.run('case-compile', 'refused-in-plans.ts', ['--run', state.plan_dir, '--plans', JSON.stringify(plans.map((c) => ({ file: readyFile(c), own: c.autoid })))]);
  if (asked.code !== 0) return null;
  const said: unknown = JSON.parse(asked.stdout.trim().split(/\r?\n/).pop() || 'null');
  return new Map((Array.isArray(said) ? said as Array<{ own: string; facts: RefusedFact[] }> : []).map((one) => [one.own, one.facts]));
}
/**
 * A case can wait for a place long after it was heard: of 136 that were sent back at once 112 did, and 66 of them would have read that no run had carried the command out after a batch had passed with it. What has come back since is in the text that its writer gets.
 */
async function saidAsOfNow(state: PipelineState, c: CaseState, returns: string | null, g: Pick<Gates, 'run'>): Promise<void> {
  const places = c.finished?.places;
  if (places === undefined || !c.carry?.startsWith(FINISHED_PLAN) || returns === c.heard) return;
  const facts = ((await refusedIn(state, [c], g))?.get(c.autoid) ?? []).filter(({ place }) => places.includes(place));
  if (facts.length) c.carry = saidFirst(FINISHED_PLAN, withinRoom(facts));
}
/** That a finished plan goes to a writer first for commands which the devices refused each time, for people. */
const refusedNote = (c: CaseState): string => `${planName(c)}里有命令，在以前执行过的其他用例里多次被设备拒绝，先由编写子代理决定要不要改`;
/** Of these commands a case has still to be told, those left out that it was told of. */
const owe = (c: CaseState, places: readonly string[]): void => { const left = [...new Set(places)].filter((place) => !c.told_refused?.includes(place)); if (left.length) c.owed_refused = left; else delete c.owed_refused; };
const toldOf = (c: CaseState, places: readonly string[]): void => { if (places.length) c.told_refused = [...new Set([...c.told_refused ?? [], ...places])]; };
/** carried: the plan was not written in this run but taken into it; what becomes of one that is sent back is for its caller. */
async function writeEnded(state: PipelineState, c: CaseState, g: Gates, finished: boolean, passed = false, carried = false): Promise<Action | null> {
  const plans = join('cases', c.k, 'plan'), plan = join(plans, `${c.plan.index}.json`), audits = join('cases', c.k, 'audit');
  // A rejected artifact is kept with the actual reason.
  const rejected = async (reason: string, forWriter: string, kind: StopKind = 'plan_refused'): Promise<null> => {
    if (!carried && (writeAgain(c, stopWords(kind), forWriter) || await goesWithAdvice(c, stopWords(kind)))) return null;
    stop(c, reason, kind);
    c.carry = carried ? forWriter.slice(0, NOTE_CHARS) : sentBackBy(forWriter);
    return null;
  };
  let left: Awaited<ReturnType<typeof writerPlan>>;
  try { left = await writerPlan(writerFile(c)); }
  catch (error) { if (!carried && await goesWithAdvice(c, stopWords('plan_missing'))) return null; stop(c, error instanceof Error ? error.message : String(error), 'plan_missing'); c.carry = englishFact(error).slice(0, NOTE_CHARS); return null; }
  if (!left) return finished ? rejected(`没有写出 ${plan}`, `Did not write ${plan}`, 'plan_missing') : null;
  // Whatever reads the plan from here on finds one file with everything in it. A text that could not be put in is missing there too, and the check names its file.
  if (left.apart || left.over.length) await putPlan(plan, left.bytes, [...left.files, ...left.over]);
  // Remove stray sibling *.json scratch files before directory-scanning gates (command-tree.ts --plans).
  await pruneStrayPlanFiles(plans, `${c.plan.index}.json`);
  const returns = await returnsDigest(process.cwd()), checked = await checkedTwice(() => g.run('case-compile', 'check-plan.ts', ['--file', plan, '--run', state.plan_dir]));
  if (notMade(checked)) return checkUnmade(c, checked);
  if (onlyMissingSession(checked) && await outOfReach(state, c)) {
    stop(c, words(checked), 'no_session');
    return null;
  }
  if (checked.code !== 0 && !(passed && onlyProved(checked))) return rejected(words(checked), `Local plan check failed: ${toldModel(checked)}`);
  // A writer reads in its own check what the outputs so far say against its plan. The one of a plan that is taken along had not all of them, or no check that told it: of 24 plans that
  // were to run as they were, this names six, all of which look for what no device had printed. No device has run such a plan, so a writer sees the facts first and decides.
  const seen = pastOutputs(checked, 'absent_seen');
  if (seen.length) c.absent_seen = seen; else delete c.absent_seen;
  const turned = pastOutputs(checked, 'turned_networks');
  if (turned.length) c.turned_networks = turned; else delete c.turned_networks;
  const again = pastOutputs(checked, 'read_again');
  if (again.length) c.read_again = again; else delete c.read_again;
  // One that runs again as it is looks for what the device did not print, and no writer is asked of it. Of the commands that the devices refused each time a plan that is taken along is held against what is back as any other that waits (hear), where it is
  // kept for the case that nothing comes of it. Until then a case whose writers left nothing after a renewal used up its rounds and never ran.
  // Nor is one asked about that stands beside a finished plan (takeUp, renew): its own writer has read this in his check, and it would be kept in the place of the plan that was judged.
  const asks = carried && !passed && c.again === undefined && c.finished === undefined && !c.outputs_told, places = pastOutputs(checked, 'refused_places'), past = asks ? pastOutputs(checked) : [];
  // What came back after its writer had been sent he may not have read: his own checks were earlier. Then the plan is held against it as well.
  if (returns !== null && !carried && (returns === c.returns_sent || places.every((place) => c.told_refused?.includes(place)))) { c.heard = returns; toldOf(c, places); delete c.owed_refused; }
  if (past.length) {
    noteOnce(c, `${planName(c)}和以前的设备输出对不上，先由编写子代理决定要不要改`);
    // Until 3.52.0 it was lost where no writer left another plan that the checks take, and the case with it after three rounds.
    await mkdir(dirname(readyFile(c)), { recursive: true }); await replaceFile(readyFile(c), await readFile(plan));
    await keepFinished(c, { anew: true });
    c.stage = 'accepted'; c.attempts.write = 0; delete c.pending;
    c.carry = saidFirst('The plan in the plan file was taken along. The checks take it, and its self-check says this of the outputs of earlier runs:', past);
    return null;
  }
  // Decision 227: a plan its writer declared skipped is not handed to the merge, where it refused the merge of every case. The case stops with
  // the writer's reason and is left out of the next plan run; the other cases go on.
  const declared = await readJson(plan).catch(() => null);
  if (isPlanIr(declared)) { await mkdir(dirname(draftFile(c)), { recursive: true }); await replaceFile(draftFile(c), await readFile(plan)); }
  if (isRecord(declared) && declared.handling === 'skipped' && !carried && c.finished === undefined && await backToPassed(c, String(declared.reason ?? '') || stopWords('writer_skipped'))) return null;
  if (isRecord(declared) && declared.handling === 'skipped') { stop(c, String(declared.reason ?? ''), 'writer_skipped'); return null; }
  if (carried && await stillReleased(state, c, g)) return setReady(c);
  return checkJudgment(state, c, g, carried);
}

/** The finished plan of a case before the devices: the program checks its commands against the command tree, and an auditor what it checks (auditApplied). */
async function checkJudgment(state: PipelineState, c: CaseState, g: Gates, carried: boolean): Promise<Action | null> {
  const plans = join('cases', c.k, 'plan'), audits = join('cases', c.k, 'audit');
  await makeWhole(c);
  const rejected = (reason: string, forWriter: string, kind: StopKind = 'audit_unfinished'): null => {
    stop(c, reason, kind);
    c.carry = forWriter.slice(0, NOTE_CHARS);
    return null;
  };
  const commands = await checkedTwice(() => g.run('case-compile', 'command-tree.ts', ['--plans', plans, '--run', state.plan_dir]), treeNotMade);
  if (treeNotMade(commands)) return checkUnmade(c, commands);
  if (commands.code !== 0) {
    // The commands of the plan do not hold against the command tree: that is for a writer to change.
    const forWriter = `Command verification failed: ${toldModel(commands)}`;
    return !carried && (writeAgain(c, stopWords('plan_refused'), forWriter) || await goesWithAdvice(c, stopWords('plan_refused'))) ? null : rejected(`命令验证没有通过：${words(commands)}`, carried ? forWriter : sentBackBy(forWriter), 'plan_refused');
  }
  // Until 3.46.0 the same note began with the choice of the user.
  c.review = c.review?.map((note) => (note.endsWith(MODEL_JUDGE_NOTE) ? MODEL_JUDGE_NOTE : note));
  noteOnce(c, MODEL_JUDGE_NOTE);
  const unsettled = unsettledCommands(commands);
  if (unsettled) noteOnce(c, `${planName(c)}有 ${unsettled} 步命令，按命令树检查没有得出结论，也没有别的判断。请您对照手册确认这些命令`);
  const bare = noCommandChecked(commands);
  if (bare) noteOnce(c, `${planName(c)}${bare.skipped ? '标为跳过' : '没有一步下发设备命令'}，所以没有检查命令。请您确认这条用例本来就不用下发设备命令`);
  await mkdir(audits, { recursive: true });
  const briefed = await g.run('case-compile', 'fidelity-brief.ts', ['--run', state.plan_dir, '--plans', plans, '--out', audits]);
  if (briefed.code !== 0) return rejected(`场景保真简报没有生成：${words(briefed)}`, `Failed to generate scenario fidelity brief: ${toldModel(briefed)}`);
  return auditApplied(state, c, g, false);
}

async function pendingBriefs(audits: string): Promise<string[]> {
  const names = await readdir(audits).catch(() => [] as string[]);
  return names.filter((n) => n.endsWith('.brief.json') && !names.includes(n.replace(/\.brief\.json$/, '.verdict.json'))).sort();
}

/** The case is due a blind audit. It waits for a place, and fill gives it the first one. */
function auditDue(c: CaseState): null { c.stage = 'auditing'; c.audit_waits = true; delete c.pending; return null; }
const auditWaits = (c: CaseState) => c.stage === 'auditing' && c.audit_waits === true;

async function dispatchAudit(state: PipelineState, c: CaseState, g: Pick<Gates, 'run'>): Promise<Action> {
  const audits = join('cases', c.k, 'audit'), brief = (await pendingBriefs(audits))[0]!;
  const attempt = (c.audits ?? 0) + 1;
  const task = join('tasks', 'audit', `${c.k}-${c.attempts.write}-${attempt}.md`);
  const note = [c.decision, ...absentNote(c.absent_seen), ...(c.turned_networks ?? []), ...(c.read_again ?? [])].filter(Boolean).join(' '), reads = join(workRoot(state), READS_DIRECTORY);
  const made = await g.run('case-compile', 'task-brief.ts', ['--role', 'fidelity', '--case', `${c.plan.index}.json`, '--brief', join(audits, brief), '--out', join(audits, brief.replace(/\.brief\.json$/, '.verdict.json')), '--task-file', task, '--rules', state.plan_dir, ...(existsSync(reads) ? ['--device-reads', reads] : []), ...(note ? ['--note', note] : [])]);
  if (made.code !== 0) throw ofKind({ kind: 'task_not_made', what: 'audit', autoid: c.autoid }, new Error(`生成保真审核任务失败（${c.autoid}）：${words(made)}`));
  c.stage = 'auditing'; c.audits = attempt; delete c.pending; delete c.audit_waits;
  return (c.action = taskFor(c, 'audit', AUDITOR, made.stdout.trim()));
}

/** What fidelity-apply.ts printed; null where it printed no report. */
function auditReport(applied: ToolRun): { refused: boolean; attention: Record<string, unknown>[]; rows: Record<string, unknown>[] } | null {
  let value: unknown;
  try { value = JSON.parse(applied.stdout.slice(applied.stdout.indexOf('{'), applied.stdout.lastIndexOf('}') + 1)); } catch { return null; }
  const records = (list: unknown): Record<string, unknown>[] => (Array.isArray(list) ? list.filter(isRecord) : []);
  return isRecord(value) ? { refused: value.ready === false, attention: records(value.attention), rows: records(value.rows) } : null;
}

/** Whether the auditor found the plan wanting. A verdict that cannot be used, or one that names no step of the plan, says nothing of the plan. */
function planRefused(applied: ToolRun): boolean {
  const { rows, attention } = auditReport(applied) ?? { rows: [], attention: [] };
  return rows.length ? rows.some((row) => row.verdict === 'changed' || row.verdict === 'unrealized') : attention.some((row) => row.state !== '未知');
}

export function auditRefusal(applied: ToolRun): string {
  const report = auditReport(applied);
  return report?.refused ? report.attention.map((row) => String(row.message ?? '')).filter(Boolean).join('；') || '检查结果没有并入' : '';
}
/**
 * The same for the writer of the plan. findings: each step that was sent back, with the whole reason. advice: what holds for every step of a kind, each sentence once.
 * What the verdict itself lacks is in it only where nothing was found against the plan: a writer cannot mend it.
 */
function auditForWriter(applied: ToolRun): { findings: string; advice: string[] } {
  const attention = auditReport(applied)?.attention ?? [], against = attention.filter((row) => row.state !== '未知'), rows = against.length ? against : attention;
  return {
    findings: rows.map((row) => String(row.english ?? '')).filter(Boolean).join('; ') || 'the verdict of the audit was not taken over',
    advice: [...new Set(rows.flatMap((row) => (Array.isArray(row.advice) ? row.advice.map(String) : [])))],
  };
}
/**
 * Which steps of its draft the writer finds under the numbers of an audit, which reads the plan in the form it is sent in. A plan that is sent back stands in its file as the draft it was, also where the file has it as it was sent: a renewal
 * takes the finished plan along, and its writer gets the draft again (giveBackDraft). Where no draft is kept the file has the numbers that the audit read.
 */
async function numbersIn(state: PipelineState, c: CaseState, findings: readonly string[]): Promise<string | null> {
  try {
    const left = await readJson(writerFile(c)), kept = isPlanIr(left) ? left : await readJson(draftFile(c)).catch(() => null);
    if (!isPlanIr(kept) || left !== kept && toolCalls(kept as unknown as Record<string, unknown>).length) return null;
    const sent = isPlanIr(left) ? await resolvePlanWithRunDir(left, state.plan_dir) : { ok: true as const, value: left };
    return sent.ok === false ? null : asWritten(parsePriorPlanSnapshot(sent.value, new Set()), findings);
  } catch { return null; }
}
/** The words of an auditor for a note among others: too long, they keep their end from the beginning of a sentence on, because an auditor says first what holds, and what does not at the end. For people. */
function itsEnd(said: string, room: number, before = (chars: number): string => `前面 ${chars} 字略去。`): string {
  if (said.length <= room) return said;
  const cut = said.length - room, next = said.slice(cut).search(/(?<=[。；！？]|[.;!?]\s)/), from = next > 0 && next < room / 2 ? cut + next : cut;
  return `${before(from)}${said.slice(from)}`;
}
/** What an audit found, out of the note that it left for a writer (audit_note), as the runs of the case are told with it. */
const foundIn = (note: string | undefined): string | undefined => { const said = /^- (.+)$/m.exec(note ?? '')?.[1]; return said === undefined ? undefined : itsEnd(said, FOUND_CHARS, (chars) => `(${chars} characters before this are left out) `); };
/**
 * An audit has judged the plan, and what one before found is over (audit_before). So it is beside the run in which that very plan had passed (refused_pass.again): what this audit found takes its place, and nothing does where it
 * lets the plan go. The audit of 3.41 had sent back plans that passed and that the one of 3.42 let go.
 */
function judgedAnew(c: CaseState, found?: string): void {
  delete c.audit_before;
  if (!c.refused_pass?.again) return;
  if (found === undefined) delete c.refused_pass; else c.refused_pass = { in: c.refused_pass.in, why: found };
}
/**
 * What it found, for people: each test step with the reason in the auditor's own words, and without what the writer is told to do about it. byAuditor: a judgment service is
 * asked whether the plan keeps each step, and gives no counterexample.
 */
function auditFindings(applied: ToolRun, byAuditor: boolean, room = Infinity): string {
  const found: Readonly<Record<string, string>> = { changed: byAuditor ? '（设备做错了，自动化用例也会通过）' : '', unrealized: '（自动化用例里没有对应的步骤）' };
  const all = auditReport(applied)?.rows ?? [], place = stepPlaces(all.map((row) => row.n)), rows = all.filter((row) => Object.hasOwn(found, String(row.verdict))), each = Math.floor(room / Math.max(1, rows.length));
  return rows.map((row) => `测试步骤 ${place(row.n)}${found[String(row.verdict)]}：${itsEnd(String(row.rationale ?? '没有写理由'), each)}`).join('；') || itsEnd(auditRefusal(applied), each);
}

/** The test steps that an audit found something at, for a note that a person reads. What it says of them is written for the writer of the plan, and names its blocks: it stands in the state and in delivery.json. */
const stepsFound = (findings: string): string => adviceHeads(findings).join('、') || itsEnd(findings, NOTE_CHARS);

/** The plan of the case is the one that goes to the devices. */
async function setReady(c: CaseState): Promise<null> {
  const name = `${c.plan.index}.json`, kept = join('cases', c.k, 'ready', name);
  await mkdir(dirname(kept), { recursive: true });
  await replaceFile(kept, await readFile(join('cases', c.k, 'plan', name)));
  c.ready_sha256 = await sha256File(kept);
  c.stage = 'ready'; delete c.pending; delete c.finished; await noteAdvice(c); if (c.audit_advice === undefined) judgedAnew(c);
  return null;
}
/** What the audit in the finished plan of a case found against it, noted with the case for as long as it has that plan. */
async function noteAdvice(c: CaseState): Promise<void> {
  const plan = await readJson(readyFile(c)).catch(() => null), found = adviceIn(isRecord(plan) ? planDataOf(plan) : undefined);
  if (found === undefined) delete c.audit_advice; else c.audit_advice = found;
  delete c.advised; delete c.went_back;
}
/** The numbers of the test steps in what an audit found, as this version counts them: 3.47.0 counted by the ids of the record. */
async function numberAdvice(c: CaseState): Promise<void> {
  const plan = await readJson(readyFile(c)).catch(() => null), found = adviceIn(isRecord(plan) ? planDataOf(plan) : undefined);
  if (found !== undefined) c.audit_advice = found;
}
const advisedFile = (c: CaseState): string => join('cases', c.k, 'advised', `${c.plan.index}.json`);
/** The draft of that plan, which a later writer of the case gets back with it (giveBackDraft). */
const advisedDraft = (c: CaseState): string => join('cases', c.k, 'advised', 'source', `${c.plan.index}.json`);
async function keepAdvised(c: CaseState): Promise<void> {
  c.advised = planName(c);
  await rm(advisedDraft(c), { force: true });
  if (existsSync(draftFile(c))) { await mkdir(dirname(advisedDraft(c)), { recursive: true }); await replaceFile(advisedDraft(c), await readFile(draftFile(c))); }
}
const passedFile = (c: CaseState): string => join('cases', c.k, 'advised', 'passed', `${c.plan.index}.json`), passedDraft = (c: CaseState): string => join('cases', c.k, 'advised', 'passed', 'source', `${c.plan.index}.json`);
/** The plan goes to a writer for what an audit found in it alone. The run that it had passed in is looked for where the case no longer names it: a case that has waited for its auditor does not (exclude). */
async function keepPassed(state: PipelineState, c: CaseState, passedIn: string | undefined): Promise<void> {
  const plan = await readFile(advisedFile(c)), work = workOf(JSON.parse(plan.toString('utf8'))), dir = passedIn ?? (await runsOf(state, c)).findLast((run) => run.passed && run.work === work)?.returns;
  await mkdir(dirname(passedDraft(c)), { recursive: true });
  await rm(passedDraft(c), { force: true });
  if (existsSync(advisedDraft(c))) await replaceFile(passedDraft(c), await readFile(advisedDraft(c)));
  await replaceFile(passedFile(c), plan);
  c.had_passed = { name: c.advised!, ...(dir === undefined ? {} : { in: dir }), since: c.had_passed?.since ?? c.prior?.length ?? 0, ...(c.had_passed?.waited ? { waited: true as const } : {}), ...(c.had_passed ? (c.had_passed.told ? { told: c.had_passed.told } : {}) : c.told ? { told: c.told } : {}) };
}
/**
 * An audit advises, and its advice takes no case away that had passed (the owner's decision of 2026-12-25; in one review two of seven such cases were lost). Where nothing better has come of the case it has the plan again that had passed, with what the
 * audit found in it. That plan is neither audited nor written again under the same question, and stands as any that has passed: it runs in the run for delivery. `why`: what became of the plans that were written for the advice. No case goes back once an
 * analysis has laid a failure of a later plan on the device: the later one asks more of the device, and the one that had passed would go around what it fails at.
 */
async function backToPassed(c: CaseState, why: string): Promise<boolean> {
  const { had_passed: had } = c, file = writerFile(c);
  if (had === undefined || !existsSync(passedFile(c)) || c.prior?.slice(had.since).some((run) => run.attribution === 'target_side')) return false;
  // What the user has decided since that plan was written it does not know, and a failure that he has ruled a defect of the device is one.
  const card = await scopeCard();
  if (decisionsOn(c, card).some((words) => !had.told?.includes(words)) || deviceDefectRulings(card, namesOf(c)).length > 0 && (c.prior?.length ?? 0) > had.since) return false;
  // An id that a writer gave a block of these plans says nothing to a reader of the report: a reason that has one stands in `review` alone.
  const plans = await Promise.all([file, draftFile(c), passedFile(c)].map((one) => readJson(one).catch(() => null))), told = plans.some((plan) => planIdsIn(why, plan, []).length > 0) ? '' : why;
  await replaceFile(file, await readFile(passedFile(c)));
  await pruneStrayPlanFiles(dirname(file), basename(file), []);
  await takeDraft(c, passedDraft(c));
  for (const key of ['had_passed', 'audit_note', 'audit_before', 'audit_refusal', 'carry', 'left_nothing', 'writer_said', 'stopped', 'stop_kind', 'lacks', 'gave_up', 'hub_refused', 'refused_pass', 'unsettled_rounds'] as const) delete c[key];
  await setReady(c);
  c.went_back = told; c.device_passed = true;
  if (had.in !== undefined) c.passed_before = had.in;
  (c.review ??= []).push(`${why.replace(/[。；]$/, '')}，改用以前通过的${had.name}，审核提的意见没有改掉（${stepsFound(c.audit_advice ?? '')}）`);
  return true;
}
/** Whether an audit that finds something against the plan of a case has no writer to tell it to: its last round is this one, or its plan runs again as it is. */
const noWriterFor = (c: CaseState): boolean => c.again !== undefined || usedRounds(c) + 1 >= MAX_ROUNDS;
/**
 * An audit advises and refuses nothing (functions/fidelity.ts). Until 2026-12-25 a case left the compile whose rounds the audits had used up, and its plans had never run. Now the plan that the last audit judged goes to the devices, with that judgment in
 * it. It is the newest one that the checks have passed. `instead`: what became of the plan that a writer of the last round was to write after it, in words for people: none came, or the checks refuse it.
 */
async function goesWithAdvice(c: CaseState, instead?: string): Promise<boolean> {
  const { advised } = c, file = writerFile(c);
  if (advised === undefined || !noWriterFor(c) || !existsSync(advisedFile(c))) return false;
  // The plan that had passed is still the newest one.
  if (c.had_passed !== undefined && (await readFile(advisedFile(c))).equals(await readFile(passedFile(c)).catch(() => Buffer.alloc(0))) && await backToPassed(c, instead ?? stopWords('plan_missing'))) return true;
  await replaceFile(file, await readFile(advisedFile(c)));
  await pruneStrayPlanFiles(dirname(file), basename(file), []);
  await takeDraft(c, advisedDraft(c));
  for (const key of ['audit_note', 'audit_refusal', 'carry', 'left_nothing', 'writer_said', 'stopped', 'stop_kind'] as const) delete c[key];
  await setReady(c);
  const found = stepsFound(c.audit_advice ?? '');
  (c.review ??= []).push(instead === undefined ? `${advised}还有审核提的意见没有改掉，照样测试执行（${found}）` : `${instead}，改用${advised}测试执行，审核提的意见没有改掉（${found}）`);
  return true;
}
/** The draft of a finished plan while its case is at a writer again (hear). The plan itself stands in `ready` until another one is finished. */
const finishedDraft = (c: CaseState): string => join('cases', c.k, 'ready', 'source', `${c.plan.index}.json`);
/** Keeps the plan that stands in `ready`, with its draft, for the case that nothing comes of its next writers. */
async function keepFinished(c: CaseState, more: { places: string[] } | { anew: true }): Promise<void> {
  const draft = await readFile(draftFile(c)).catch(() => null);
  if (draft === null) await rm(finishedDraft(c), { force: true }); else { await mkdir(dirname(finishedDraft(c)), { recursive: true }); await replaceFile(finishedDraft(c), draft); }
  if (c.previous_plan_notice !== undefined) {
    const index = c.review?.lastIndexOf(c.previous_plan_notice) ?? -1;
    if (index >= 0) c.review!.splice(index, 1);
    delete c.previous_plan_notice;
  }
  c.finished = { was: Object.fromEntries(OF_PLAN.flatMap((key) => (c[key] === undefined ? [] : [[key, c[key]]]))), ...more };
}
/**
 * The finished plan of a case that went to a writer for what came back meanwhile (hear) goes to the devices after all. It had passed the checks and its audit, so a case is no worse off for having been told. `why`: what became of the plans that were to be
 * written instead, for people. Without it a writer has handed the plan in as it was: `left` is what he left, which can have a word on what he could not settle.
 */
async function asItWas(c: CaseState, why?: string, left?: Uint8Array): Promise<boolean> {
  if (c.finished === undefined || !existsSync(readyFile(c))) return false;
  const { was, anew } = c.finished, file = writerFile(c), draft = left && isPlanIr(JSON.parse(Buffer.from(left).toString('utf8'))) ? left : await readFile(finishedDraft(c)).catch(() => null);
  await replaceFile(file, await readFile(readyFile(c)));
  await pruneStrayPlanFiles(dirname(file), basename(file), []);
  if (draft === null) await rm(draftFile(c), { force: true }); else { await mkdir(dirname(draftFile(c)), { recursive: true }); await replaceFile(draftFile(c), draft); }
  for (const key of ['audit_note', 'audit_refusal', 'carry', 'left_nothing', 'writer_said', 'stopped', 'stop_kind', 'lacks', ...OF_PLAN] as const) delete c[key];
  Object.assign(c, was);
  const notice = why === undefined ? '编写子代理决定不改，原来写好的那一份照样测试执行' : `${why.replace(/[。；]$/, '')}，改用原来写好的那一份${anew ? '，重新检查和审核' : '测试执行'}`;
  (c.review ??= []).push(notice);
  // Rechecking the plan in the new version did happen. Only a claim about which plan will run can go stale.
  if (!anew || why === undefined) c.previous_plan_notice = notice;
  // It has not been judged in this run: it takes the way of a plan that is taken along (goOnFromRecord), a draft that of one that was handed in. Any other keeps the judgment that is in it, and no auditor is asked where that still holds (stillReleased).
  if (anew) { await noteAdvice(c); delete c.finished; delete c.pending; c.outputs_told = true; c.stage = 'accepted'; c.after_record = { plan: isPlanIr(await readJson(file).catch(() => null)) ? 'handed_in' : 'ready' }; return true; }
  await setReady(c);
  return true;
}
/**
 * What such a case stops for is no end of it, and nobody waits for an answer: no writer left a plan that the checks take, the audit sent the new one back twice in a round that is not its last (in its last one a case goes with the advice, goesWithAdvice: the
 * finished plan sends what every device has refused so far), or a call for it brought no answer. Only what
 * the user has ruled ends it. A new plan that the checks took and whose audit alone was not made or came to no end stays: it is audited once the others have ended, as that of any case. Where that brings no answer either, the finished
 * one goes out: until 3.52.0 the case was in no delivery of that launch then, and none of its two plans had run. A case that had passed has that plan again in the same way, where the later one waits a second time.
 */
async function asTheyWere(state: PipelineState): Promise<void> {
  for (const c of state.cases) if (c.finished !== undefined && c.stage === 'stopped' && c.stop_kind !== 'defect_ruled' && (!auditOpen(c.stop_kind) || c.finished.waited)) await asItWas(c, c.stop_kind === 'check_lacking' ? lackingCause(c.lacks) : stopWords(c.stop_kind, c.stopped));
  for (const c of state.cases) if (c.had_passed?.waited && c.finished === undefined && c.stage === 'stopped' && WAITS.has(c.stop_kind)) await backToPassed(c, stopWords(c.stop_kind, c.stopped));
}
/**
 * Whether the audit that released a plan taken along still holds: an auditor would be given the very brief that was judged. Without this a new recomposition pack, or manuals published again, had every plan
 * audited once more whose question had not changed. A plan that was released under other words of the audit is audited anew. A judgment that does not hold is taken out of the plan.
 */
async function stillReleased(state: PipelineState, c: CaseState, g: Gates): Promise<boolean> {
  const plans = join('cases', c.k, 'plan'), file = join(plans, `${c.plan.index}.json`), audits = join('cases', c.k, 'audit'), plan = await readJson(file).catch(() => null);
  const data = isRecord(plan) ? planDataOf(plan) : undefined;
  if (!isRecord(data) || data.fidelity === undefined) return false;
  const briefed = await g.run('case-compile', 'fidelity-brief.ts', ['--run', state.plan_dir, '--plans', plans, '--out', audits]);
  const said: unknown = briefed.code === 0 && briefed.stdout.includes('{') ? JSON.parse(briefed.stdout.slice(briefed.stdout.indexOf('{'))) : null, released = isRecord(said) && Array.isArray(said.briefs) && said.briefs.some((row) => isRecord(row) && (row.released === true || c.audit_advice !== undefined && row.judged === true));
  // The brief that nobody is asked about would be taken for one that waits for its auditor.
  if (released) await rm(audits, { recursive: true, force: true });
  else { delete data.fidelity; await replaceFile(file, JSON.stringify(plan, null, 2) + '\n'); }
  return released;
}

async function auditApplied(state: PipelineState, c: CaseState, g: Pick<Gates, 'run'> & Partial<Gates>, afterAudit: boolean): Promise<Action | null> {
  const plans = join('cases', c.k, 'plan'), plan = join(plans, `${c.plan.index}.json`), audits = join('cases', c.k, 'audit');
  // The words of an audit go to the writer whole, whichever way the plan comes back to one.
  const rejected = (reason: string, forWriter: string, kind: StopKind): null => {
    stop(c, reason, kind);
    c.carry = forWriter;
    return null;
  };
  if ((await pendingBriefs(audits)).length) {
    // An auditor that ended without its file has judged nothing, and one more is asked.
    if (!afterAudit || c.audits === 1) return auditDue(c);
    stop(c, '场景保真审计没有做完：保真审核没有交回有效判断', 'audit_unfinished');
    return null;
  }
  await makeWhole(c);
  // The judged plan is kept beside the draft, which its writer goes on from (goesWithAdvice).
  const applied = await g.run('case-compile', 'fidelity-apply.ts', ['--run', state.plan_dir, '--plans', plans, '--briefs', audits, '--into', dirname(advisedFile(c))]);
  if (applied.code !== 0) return rejected(`场景保真审计没有做完：${words(applied)}`, `The scenario fidelity audit could not be completed: ${toldModel(applied)}`, 'audit_unfinished');
  const refused = auditRefusal(applied), { findings, advice } = auditForWriter(applied);
  // One more auditor, who is not told of the first, judges the same brief before a plan goes back, and where a verdict cannot be used, which is no fault of the plan. In two trials one
  // auditor sent back three of 25 sound plans each time, and both together one; of 25 faulty plans one auditor found 20 or 21, and both together 19.
  if (refused && afterAudit && (c.audits === 1 || planRefused(applied) && c.first_findings === undefined && (c.audits ?? 0) < 3)) {
    if (planRefused(applied)) c.first_findings = findings; else delete c.first_findings;
    for (const name of (await readdir(audits).catch(() => [] as string[])).filter((one) => one.endsWith('.verdict.json'))) await rename(join(audits, name), join(audits, name.replace(/\.verdict\.json$/, '.first-audit.json')));
    (c.review ??= []).push(planRefused(applied) ? `审核认为${planName(c)}发现不了设备的错误，又请了第二位审核（${stepsFound(auditFindings(applied, afterAudit))}）` : '第一位审核交回的结果不能用，又请了一位审核');
    return auditDue(c);
  }
  const first = c.first_findings; delete c.first_findings;
  if (refused && !planRefused(applied)) return rejected(`场景保真审计没有做完，审核交回的结果不能用：${refused}`, `The scenario fidelity audit gave no usable verdict: ${findings}`, 'audit_unfinished');
  if (refused) {
    // An audit that names what the plan changed is new evidence for the writer, who never saw it: one rewrite in a round, with that reason and the plan as it was handed
    // in. It is no repeat of a failed task (decision 388). Of 59 plans sent back in an earlier compile 38 held after one rewrite. A plan sent back after that ends
    // the round for the case (reopen).
    const round = c.prior?.length ?? 0;
    c.audit_refusal = auditFindings(applied, afterAudit);
    // The findings come last and whole: an auditor says first what holds, and what does not at the end. Cut at 1,500 characters, two of four such notes lost that.
    const numbers = await numbersIn(state, c, [findings, first ?? '']);
    c.carry = c.audit_note = ['An independent audit sent the plan of this case back: change what it names and keep the rest.', ...advice, `- ${findings}`, ...(first === undefined || first === findings ? [] : [`- Another auditor, who judged the same plan apart: ${first}`]), ...(numbers ? [numbers] : [])].join('\n');
    judgedAnew(c, foundIn(c.audit_note));
    await keepAdvised(c);
    if (c.again !== undefined && await goesWithAdvice(c)) return null;
    // What was noted with an earlier plan is not said of this one, and lets it go nowhere (stillReleased, carryPlans).
    delete c.audit_advice; delete c.went_back;
    if (c.audit_rewrite !== round) {
      c.audit_rewrite = round;
      (c.review ??= []).push(`${planName(c)}没有通过审核，带着原因又写了一次（${stepsFound(auditFindings(applied, afterAudit))}）`);
      c.stage = 'accepted'; delete c.pending;
      return null;
    }
    if (await goesWithAdvice(c)) return null;
    stop(c, `场景保真审计没有通过：${c.audit_refusal}`, 'audit_refused');
    return null;
  }
  return setReady(c);
}

/** States written by an earlier pack may contain a pending gate. Its actual reason is kept, and no model call is made again, no record is checked again and no hand-in is repeated. */
function finishWaiting(state: PipelineState): void { for (const row of state.cases) if (row.pending && !row.deferred_record) stop(row, row.pending); }

// The places are given stage by stage (decisions 264 and 396): a free place goes to a due blind audit, then to a case that waits for its recomposition, then to one that waits for a writer. The audits
// of what does not run in this round come last (passed_before): under a new pack 61 of them were due at once, and eight writers waited behind them.
async function fill(state: PipelineState, g: Pick<Gates, 'run'> & Partial<Gates>, actions: Action[], failed?: (c: CaseState, error: unknown) => void, leave?: (c: CaseState) => boolean): Promise<void> {
  if (state.host_reads && g.start && g.hub && g.token) await hostReadReference(state, g).catch(() => undefined);
  await goOnFromRecord(state, g, actions, leave);
  closingsStand(state);
  const running = () => state.cases.filter(atWork).length;
  // An audit takes about a minute and a writer about twenty. As the last in the queue a finished plan waited 74 minutes on average in a real compile, and one that was sent back was written again that much later.
  const audit = async (due: (c: CaseState) => boolean): Promise<void> => {
    for (const c of state.cases) {
      if (running() >= state.width) break;
      if (!auditWaits(c) || !due(c)) continue;
      try { actions.push(await dispatchAudit(state, c, g)); }
      catch (error) { stop(c, `场景保真审计没有做完：${error instanceof Error ? error.message : String(error)}`, 'audit_unfinished'); }
    }
  };
  await audit((c) => c.passed_before === undefined);
  for (const c of state.cases) {
    if (running() >= state.width) break;
    if (c.stage !== 'queued') continue;
    const lacks = await withoutExpectation(state, c);
    if (lacks !== undefined) { stop(c, lacks, 'expectation_missing'); continue; }
    try { actions.push(await dispatchRecompose(state, c, g)); }
    catch (error) { stop(c, `重组任务没有生成：${error instanceof Error ? error.message : String(error)}`, 'record_task_not_made'); }
  }
  let away = false;
  for (const c of state.cases) {
    if (running() >= state.width) break;
    if (c.stage !== 'accepted' || c.after_record) continue;
    // A Hub that did not answer for the brief of one case is not asked for those of the others in the same command.
    if (away && !existsSync(join(state.plan_dir, 'briefs', `${runIndex(c)}.md`))) continue;
    let action: Action | null = null;
    // A case whose writer task cannot be made stops with what the brief tool said, wherever the pipeline was about to send it: thrown on, the same words ended the whole call without a reason
    // and without saving the state, so every launch after it stopped at the same place (a real compile, 2026-12-14).
    try { action = await toWriter(state, c, g); } catch (error) { (failed ?? taskNotMade)(c, error); }
    if (action) actions.push(action);
    away ||= c.hub_away !== undefined;
  }
  await audit((c) => c.passed_before !== undefined);
  await asTheyWere(state);
}

/** A subagent is at work on the case, or its result is being judged. A record that is checked and waits for its hand-in, or a plan that waits for its audit, holds no place. */
const handInWaits = (c: CaseState): boolean => c.stage === 'recomposing' && c.deferred_record !== undefined;
const atWork = (c: CaseState): boolean => RUNNING.includes(c.stage) && !auditWaits(c) && !handInWaits(c) && !handInCut(c);
/** Its record waits for its hand-in, or for the Hub to be asked for it again, or it is accepted and what the case had before goes on from it (goOnFromRecord). */
const toCheck = (c: CaseState): boolean => handInWaits(c) || handInCut(c) || (c.stage === 'accepted' && c.after_record !== undefined);
const taskNotMade = (c: CaseState, error: unknown): void => stop(c, `编写任务没有生成：${error instanceof Error ? error.message : String(error)}`, 'task_not_made');

export function summary(state: PipelineState, actions: Action[]): Step {
  const running = state.cases.filter(atWork).map((c) => label(c.stage === 'recomposing' ? 'recompose' : c.stage === 'writing' ? 'write' : 'audit', c.k));
  const ready = state.cases.filter((c) => c.stage === 'ready').map((c) => c.k);
  const stopped = state.cases.filter((c) => c.stage === 'stopped').map((c) => ({ label: `${c.k} ${c.autoid}`, reason: c.stopped ?? '' }));
  const queued = state.cases.filter((c) => c.stage === 'queued' || c.stage === 'accepted' || auditWaits(c) || handInWaits(c)).length;
  const excluded = state.cases.filter((c) => c.stage === 'excluded' && !c.next_round).map((c) => ({ label: `${c.k} ${c.autoid}`, reason: c.excluded ?? '' })), toCome = state.cases.filter((c) => c.next_round).length;
  const allDone = !running.length && !queued && !actions.length;
  // A case is handed its stages in order, so one that has not reached a stage will still be handed it
  const before = (...stages: Stage[]) => state.cases.filter((c) => stages.includes(c.stage)).length;
  const pending = { recompose: before('queued'), write: before('queued', 'recomposing', 'accepted') - state.cases.filter((c) => c.after_record?.plan).length, audit: before('queued', 'recomposing', 'accepted', 'writing') + state.cases.filter(auditWaits).length };
  const waiting = state.cases.filter((c) => c.pending && c.stage !== 'stopped' && c.stage !== 'ready').map((c) => ({ label: c.stage === 'accepted' ? c.k : label(c.stage === 'recomposing' ? 'recompose' : c.stage === 'writing' ? 'write' : 'audit', c.k), reason: c.pending! }));
  const round = state.cases.filter((c) => c.stage !== 'excluded' && inRun(c) && c.passed_before === undefined), progress = { of: round.length, recomposed: round.filter((c) => c.stage !== 'queued' && c.stage !== 'recomposing').length, written: round.filter((c) => c.stage === 'ready').length };
  const left = state.cases.filter(toCheck).length, taken = state.cases.filter((c) => handInWaits(c) && c.after_record?.unanswered !== undefined), away = state.cases.filter((c) => c.stage === 'accepted' && c.hub_away !== undefined);
  const unanswered = [...taken.map((c) => ({ label: label('recompose', c.k), reason: c.after_record!.unanswered! })), ...away.map((c) => ({ label: label('write', c.k), reason: c.hub_away! }))];
  const message = [
    actions.length ? `等待启动 ${actions.length} 个子代理` : '',
    running.length ? `正在进行 ${running.length} 个` : '',
    queued ? `排队 ${queued} 条` : '',
    `就绪 ${ready.length} 条`,
    stopped.length ? `停下 ${stopped.length} 条` : '',
    excluded.length ? `${excluded.length} 条不放进自动化用例 Excel` : '',
    toCome ? `${toCome} 条留到下一轮重新编写` : '',
    waiting.length ? `等待 ${waiting.length} 条` : '',
    taken.length ? `${taken.length} 条沿用的重组记录 Hub 还没有答复` : '',
    away.length ? `${away.length} 条在等 Hub 恢复，还没有开始编写` : '',
  ].filter(Boolean).join('，');
  return { actions, running, ready, stopped, queued, all_done: allDone, message, pending, progress, ...(left ? { to_check: left } : {}), ...(waiting.length ? { waiting } : {}), ...(unanswered.length ? { unanswered } : {}), ...(excluded.length ? { excluded } : {}) };
}

const withSettled = async (state: PipelineState, step: Step): Promise<Step> => { const { settled, partly } = await batchesToSend(state); return { ...step, ...(settled.length ? { settled } : {}), ...(partly.length ? { partly } : {}) }; };

const saveState = async (path: string, state: PipelineState): Promise<void> => { await ownLaunch(); await replaceFile(path, JSON.stringify(state, null, 2) + '\n'); };

function advanceGate(state: PipelineState, c: CaseState, g: Gates, finished: boolean): Promise<Action | null> {
  if (c.stage === 'recomposing') return recomposeEnded(state, c, g, finished);
  if (c.stage === 'writing') return writeEnded(state, c, g, finished);
  return auditApplied(state, c, g, true);
}

/**
 * Where the last run speaks against something else than the plan, the same plan is a plan of the next round too and confirms that (decision 218): the analysis laid the
 * failure on the device or on something that passes, or the checks of that run read the replies of other commands. Its writer is told so in these words. Null where the
 * plan has to be another one: also where its runs were counted (waysOf). A writer who was told that he may hand in a plan that lacks a switch as it is spent every round of its case on that plan.
 */
function sameAgain(c: CaseState): string | null {
  const last = c.prior?.at(-1);
  if (last?.settled) return null;
  const why = last?.misread ? 'That run says nothing of this plan' : last?.attribution === 'target_side' ? 'The failure analysis puts the cause at the device' : last?.attribution === 'transient' ? 'The failure analysis puts the cause at something that passes' : null;
  return why === null ? null : `${why}. The plan may be handed in as it is and then runs once more, or it may be changed`;
}
/**
 * What a writer left is told from its file, not from the words it ended with. The plan as the writer found it is no new one (planDigest): the case gets the one further writer of
 * its round, and a rework does not send the plan of the last round to the device again, unless it may be the same (sameAgain) and the writer handed it in: one that
 * says it is blocked did not. A new file is checked and audited as any other, the one of a writer that used all its requests too. A call that ended without a hand-back
 * and left no new file says nothing of the case: nothing of it changes, and no other writer is sent for it (decision 388). A writer that used up its requests (`usedUp`) was answered each time: where it left
 * no new file the round of the case is over, without the one further writer, which would have as many requests for the same task. One that says which check of the executor an expected result lacks (`lacks`) ends the case,
 * whatever is in the file: no writer and no round changes what the executor has. `said`: what one that was blocked wrote of the obstacle, for the next writer and for the report.
 */
async function writerLeft(c: CaseState, notReturned?: string, blocked = false, usedUp = false, lacks?: string, said?: string): Promise<'plan' | 'nothing' | 'unanswered'> {
  if (said === undefined) delete c.writer_said; else c.writer_said = said;
  // Undefined: a file that cannot be taken. writeEnded says why.
  const file = writerFile(c), found = await writerPlan(file).catch(() => undefined), bytes = found?.bytes ?? null;
  const asFound = c.draft_sha256 === undefined ? undefined : bytes ? isPlan(c.draft_sha256, bytes) : c.draft_sha256 === '';
  if (asFound === false) { delete c.audit_advice; delete c.went_back; delete c.audit_note; delete c.audit_before; delete c.hub_refused; delete c.unsettled_rounds; delete c.outputs_told; delete c.refused_pass?.again; }
  if (notReturned === undefined || usedUp || asFound === false) delete c.taken_up;
  if (lacks !== undefined && c.finished === undefined && await backToPassed(c, plainSentence(said) ?? lackingCause(lacks))) return 'nothing';
  if (lacks !== undefined) { c.lacks = lacks; stop(c, said ?? lackingCause(lacks), 'check_lacking'); return 'nothing'; }
  const nothing = async (reason: string, forWriter: string): Promise<'nothing'> => { c.left_nothing = forWriter; if (!writeAgain(c, stopWords('plan_missing')) && !await goesWithAdvice(c, stopWords('plan_missing'))) stop(c, reason, 'plan_missing'); return 'nothing'; };
  const plan = (): 'plan' => { delete c.carry; return 'plan'; }, left = bytes ? 'left the plan as it was' : 'wrote no plan file';
  if (notReturned !== undefined) {
    if (usedUp && asFound !== false) { c.left_nothing = `The writer before you used up its model requests, and ${left}.`; if (!await goesWithAdvice(c, stopWords('plan_missing'))) stop(c, `${notReturned}，没有交出自动化用例`, 'plan_missing'); return 'nothing'; }
    if (asFound !== false) return 'unanswered';
    noteOnce(c, `${planName(c)}是编写子代理${usedUp ? '用完请求次数' : '中断'}以前写好的，照常检查和审核`);
    return plan();
  }
  if (blocked && asFound !== false) return nothing(`编写模型交回“没有写成”，${bytes ? '自动化用例没有改动' : '没有写出自动化用例文件'}${said === undefined ? '' : `。它写的原因：${said}`}`, `The writer before you handed back that it was blocked, and ${left}.${said === undefined ? '' : ` What it said of the obstacle: ${JSON.stringify(said)}`}`);
  if (found === null) return nothing(`没有写出 ${file}`, `The writer before you ${left}.`);
  // The finished plan, handed in as it was by a writer who was told what came back meanwhile (hear): it is his decision, and the audit that let it go still holds.
  if (bytes && !c.finished?.anew && isPlan(c.finished?.draft, bytes) && await asItWas(c, undefined, bytes)) return 'nothing';
  // One that has not been judged in this run is the plan of its case from here on, and no longer one to fall back on: put back after two auditors had refused it, it was audited again as it was, and what they had found was gone.
  if (bytes && c.finished?.anew && isPlan(c.finished.draft, bytes)) { delete c.finished; c.outputs_told = true; }
  // The draft an audit sent back is not audited again as it is: another auditor's opinion of the same plan is no repair of it.
  if (bytes && asFound && c.audit_note !== undefined) { if (await goesWithAdvice(c)) return 'nothing'; stop(c, `独立审核退回后，编写模型没有改动自动化用例，不再重复审核。退回原因：${c.audit_refusal ?? '见复核记录'}`, 'audit_refused'); return 'nothing'; }
  if (bytes && asFound && c.hub_refused) return nothing('编写模型没有改动 Hub 判为错误的自动化用例，没有再交给 Hub', 'The writer before you handed in the plan that the Hub had judged wrong as it was. It is not given to the Hub again unchanged.');
  if (!bytes || !isPlan(c.ran_sha256, bytes) || !c.prior?.length || sameAgain(c) !== null) return plan();
  return nothing(`编写模型没有写出新的自动化用例，自动化用例和上一轮测试执行用的相同，没有再次测试执行`, 'The writer before you handed in the plan of the last round as it was. It does not run again unchanged.');
}

/** Where a case stands, for people: what the records of a launch say of it, and what the work folder says. */
const STANDS: Record<Stage, string> = { queued: '还没有做用例重组', recomposing: '正在做用例重组', accepted: '在等待编写', writing: '正在编写', auditing: '正在审核', ready: '已经写好', stopped: '没有写成', excluded: '不再编译' };
const stepsApart = (recorded: Stage, c?: CaseState): { was: string; now?: string } => ({ was: STANDS[recorded], ...(c ? { now: c.deferred_record ? '已经重组完' : ['accepted', 'writing'].includes(c.stage) && c.attempts.write > 0 ? '已经退回重新编写' : STANDS[c.stage] } : {}) });

/**
 * A finished subagent's label. With defer a recomposer that ended is only checked and its bytes kept: the workflow gives the labels of the recomposers that ended
 * together, all but the last with defer, and the last label without it hands the records of every batch in once (and what the others kept with it).
 * Of a writer: `notReturned`, how its call ended without a hand-back; `blocked`, that it handed back that it left no plan; `usedUp`, that its call ended because it had used up its model requests;
 * `lacks`, the check that it named with `blocked`, which an expected result needs and the executor does not have; `said`, what it wrote of the obstacle.
 */
export async function next(state: PipelineState, finished: string, g: Gates, defer = false, notReturned?: string, blocked = false, usedUp = false, lacks?: string, said?: string, sent?: number): Promise<Step> {
  const match = /^(重组|编写|审计) (\d+)$/.exec(finished.trim());
  if (!match) throw new ExitFailure('invalid_parameters', `--finished 写派发时的标签，形如“重组 03”“编写 03”或“审计 03”（看到 ${finished.slice(0, 40)}）`, '传入正确标签后重试', { exitCode: SYSEXITS.EX_USAGE });
  const c = state.cases.find((row) => row.k === match[2]);
  const expected: Stage = match[1] === '重组' ? 'recomposing' : match[1] === '编写' ? 'writing' : 'auditing';
  // A launch that goes on where another was stopped can hand in a step that the one before had handed in: its answer alone was lost. What the step did stands in the state, and the answer is what is at work now.
  if (c && sent !== undefined && (c.stage !== expected || c.deferred_record || c.action?.sent !== sent)) return defer ? summary(state, atWorkNow(state)) : resume(state, g);
  if (!c || c.stage !== expected || c.deferred_record) throw ofKind({ kind: 'step_differs', k: match[2]!, ...stepsApart(expected, c) }, new CallFailure('invalid_parameters', `${finished} 已经做过，或者不在这次编译里：${c ? `工作目录里的 ${c.k} 号用例${stepsApart(expected, c).now}` : '工作目录里没有这一条用例'}`, '再启动一次编译，按工作目录里的进度继续', inEnglish(`the step ${JSON.stringify(finished)} is not one that the work folder waits for: ${c ? `the case is at ${c.stage}` : 'it has no such case'}`, 'A new launch without a run id goes on from the work folder')));
  const ofWriters = notReturned !== undefined ? '--not-returned' : blocked ? '--blocked' : usedUp ? '--used-up' : lacks !== undefined ? '--lacking-check' : null;
  if (ofWriters !== null && expected !== 'writing') throw new CallFailure('invalid_parameters', `${ofWriters} 收到 --finished ${finished}，只适用于编写标签`, `写编写标签（如“编写 03”），或不写 ${ofWriters}`);
  if (defer && expected !== 'recomposing') throw new CallFailure('invalid_parameters', `--defer yes 收到 --finished ${finished}，只适用于重组标签`, '写重组标签（如“重组 03”），或不写 --defer');
  const actions: Action[] = [];
  const grouped = defer || state.cases.some((row) => row.deferred_record && !takenAlong(row));
  if (usedUp) notReturned = '编写子代理用完了请求次数';
  if (lacks !== undefined) {
    const kinds = await lackedChecks(state.plan_dir);
    if (!blocked || !kinds.includes(lacks)) throw new CallFailure('invalid_parameters', `--lacking-check 收到 ${lacks.slice(0, 40)}${blocked ? '' : '，没有和 --blocked yes 一起写'}；这次编译的执行器没有的检查：${kinds.join('、') || '无'}`, '和 --blocked yes 一起写其中一种，或不写这个选项');
  }
  if (said !== undefined && !blocked) throw new CallFailure('invalid_parameters', '--reason 没有和 --blocked yes 一起写', '和 --blocked yes 一起写，或不写这个选项');
  const left = expected === 'writing' ? await writerLeft(c, notReturned, blocked, usedUp, lacks, said) : 'plan';
  if (left === 'unanswered') return { ...summary(state, []), nothing_left: true };
  const action = left === 'nothing' ? null : grouped && expected === 'recomposing' ? await recomposeEnded(state, c, g, true, true) : await advanceGate(state, c, g, true);
  if (left === 'plan' && notReturned !== undefined && (c.stage as Stage) === 'stopped') c.stopped = `${notReturned}\n${c.stopped}`.slice(0, NOTE_CHARS);
  if (action) actions.push(action);
  // What an audit said is kept before its folder is moved aside for the next writer. Cut off between the two, the compile gave the same audit out again, whose brief was gone. A finished plan that goes out after all is put back before that.
  if (expected === 'auditing') { await asTheyWere(state); await g.save?.(); }
  if (defer) return summary(state, actions);
  if (grouped) { await flushRecomposed(state, g, actions, takenAlong); recomposeRefused(state); }
  finishWaiting(state);
  await promoteAccepted(state, g);
  const back = await hear(state, g);
  await fill(state, g, actions, undefined, takenAlong);
  return { ...summary(state, actions), ...back };
}

const labelOf = (c: CaseState) => label(c.stage === 'recomposing' ? 'recompose' : c.stage === 'writing' ? 'write' : 'audit', c.k);

/** The returns that are there, and the cases whose finished plans wait for the devices and have not been held against them yet. A plan that passed is not asked about. */
async function unheard(state: PipelineState): Promise<{ returns: string; due: CaseState[] } | null> {
  const waiting = (await plansWaiting(state)).filter((c) => c.device_passed !== true), returns = waiting.length ? await returnsDigest(process.cwd()) : null, due = waiting.filter((c) => c.heard !== returns);
  return returns === null || !due.length ? null : { returns, due };
}
/**
 * Holds the finished plans that wait for the devices against what has come back since each was held against it last, the runs read once for all of them. One that sends a command which the devices refused each time goes to a writer first, who may hand it in
 * as it is. On 2026-12-26 the first batch of a compile came back so for one command, and 136 of the 139 plans that waited sent the same. A case is told of each command once, and only while it has a round left. It is asked before each batch is merged
 * (position, `unheard`), and by nobody else than the writers' loop while that runs: what was made ready of a workbook with the plan that is given up is not used (`uncollected`).
 */
async function hear(state: PipelineState, g: Pick<Gates, 'run'> & Partial<Gates>): Promise<{ came?: Came[] }> {
  await asTheyWere(state);
  const found = await unheard(state);
  if (found === null) return {};
  const { returns, due } = found, collection = await lastCollection(roundDirectory(state.plan_dir)), facts = await refusedIn(state, due, g), back: CaseState[] = [];
  // Facts for writers, and no check: where they cannot be had, the plans go to the devices as they would without them.
  if (facts === null) g.notes?.push('没能用取回的设备输出检查还没有执行的自动化用例，它们照样测试执行');
  // A plan that is not finished yet is asked about when it is, and a run can have passed with such a command by then.
  const each = [...new Set([...facts?.values() ?? []].flatMap((rows) => rows.flatMap((one) => (one.each ? [one.place] : []))))];
  for (const c of state.cases) if (!['ready', 'excluded'].includes(c.stage)) owe(c, [...c.owed_refused ?? [], ...each]);
  for (const c of due) {
    c.heard = returns;
    // What there is no room for is told after the next batch.
    const news = (facts?.get(c.autoid) ?? []).filter(({ place, each }) => (each || c.owed_refused?.includes(place)) && !c.told_refused?.includes(place)), told = news.slice(0, toldOfThem(news)), places = told.map(({ place }) => place);
    owe(c, news.slice(told.length).map(({ place }) => place));
    if (!told.length || usedRounds(c) >= MAX_ROUNDS) continue;
    noteOnce(c, refusedNote(c)); toldOf(c, places);
    await keepFinished(c, { places });
    // The count of its writers goes on: the plans and the tasks of a case are named by it.
    c.stage = 'accepted'; c.uncollected = collection; delete c.ready_sha256;
    // The plan that is written now has the second try of a round as any other, also where the one before had used it.
    delete c.audit_rewrite; delete c.write_again;
    c.carry = saidFirst(FINISHED_PLAN, withinRoom(told));
    back.push(c);
  }
  return back.length ? brought('refused_elsewhere', { cases: some(back) }) : {};
}

/**
 * Goes on with what needs no subagent and gives the free places out. A launch begins with it: then the tasks of those that were at work come too, to be given out again.
 * `meanwhile`: they are at work in this launch. Their cases and files are left alone, and the tasks that come are new.
 */
/** The tasks of the subagents that the state has at work. */
function atWorkNow(state: PipelineState): Action[] {
  const running = state.cases.filter((c) => atWork(c) && !c.pending), lost = running.filter((c) => c.action?.label !== labelOf(c));
  if (lost.length) throw new CallFailure('invalid_parameters', `这份状态没有记下 ${lost.map(labelOf).join('、')} 派出的任务`, '请检查原流水线的状态文件');
  return running.map((c) => c.action!);
}
export async function resume(state: PipelineState, g: Gates, meanwhile = false): Promise<Step> {
  const fresh: Action[] = [];
  if (!meanwhile) await endRuled(state);
  // Checked recompositions kept before a hand-in can still go to the Hub. No failed agent is recreated here.
  await handInAgain(state, g);
  await flushRecomposed(state, g, fresh);
  recomposeRefused(state);
  finishWaiting(state);
  await promoteAccepted(state, g);
  const back = await hear(state, g);
  await fill(state, g, fresh);
  if (meanwhile) return { ...summary(state, fresh), ...back };
  const actions = atWorkNow(state), running = state.cases.filter(c => atWork(c) && !c.pending);
  // A launch that ended while the plan of a writer was judged left it as one file. That writer is called again, and finds the texts beside the plan as its task says.
  for (const c of running) if (c.stage === 'writing' && isPlanIr(await readJson(join('cases', c.k, 'plan', `${c.plan.index}.json`)).catch(() => null))) await giveBackDraft(state, c).catch(() => null);
  return { ...summary(state, actions), ...back };
}

/** `english`, of a plan that the Hub refused: the same for its next writer (tools/open-merge.ts). */
export function stopCase(state: PipelineState, which: string, reason: string, english?: string): Step {
  const key = which.trim(), c = state.cases.find(row => row.k === key || row.autoid === key || row.plan.item === key);
  // A ruling of the user that was read since its subagent was sent has stopped the case already (endRuled): that the call brought no answer changes nothing.
  if (c?.stage === 'stopped' && c.stop_kind === 'defect_ruled') return summary(state, []);
  const running = c && RUNNING.includes(c.stage) && !c.pending && !c.deferred_record && !auditWaits(c) &&
    c.action?.label === labelOf(c) && c.action.subagent_type === (c.stage === 'recomposing' ? RECOMPOSER : c.stage === 'writing' ? WRITER : AUDITOR);
  if (!c || (c.stage !== 'ready' && !running)) throw new CallFailure('invalid_parameters', `--case 收到 ${which}，${c ? '当前状态 ' + c.stage : '不是本次编译的条目'}`, '只允许实际已派出子代理或合并被拒的就绪条目编号');
  if (!reason.trim()) throw new CallFailure('invalid_parameters', '--reason 收到空值', '写出本次实际失败事实');
  const kind: StopKind = c.stage === 'recomposing' ? 'recompose_unanswered' : c.stage === 'writing' ? 'write_unanswered' : c.stage === 'auditing' ? 'audit_unanswered' : 'hub_refused';
  if (c.stage === 'recomposing') c.record_accepted = false;
  if (state.volume) c.waits_to_end = true; else delete c.waits_to_end;
  if (kind === 'hub_refused') refusedByHub(c, { words: reason.trim(), ...(english ? { english } : {}) }); else stop(c, reason.trim(), kind);
  return summary(state, []);
}
/** What the Hub found against a case at the merge: `words` for people, `english` for its next writer. `workbook`: only the check of the workbook found something, which this pack made and no writer can change. */
interface Refusal { words: string; english?: string; workbook?: true }
/**
 * The Hub has judged the plan of a case wrong at the merge. That ends the round of the case like a plan that the checks here refuse, and its next writer is told what the check found (reopen). Where the fault is in the
 * workbook the case stops with the words of the Hub, and no writer gets it.
 */
function refusedByHub(c: CaseState, { words, english, workbook }: Refusal): void {
  if (workbook) { stop(c, words || STOPS.workbook_refused, 'workbook_refused'); return; }
  stop(c, words || STOPS.hub_refused, 'hub_refused');
  c.hub_refused = true;
  c.carry = sentBackBy(`At the merge the Hub judged the plan wrong${english ? `: ${english}` : ''}`);
}

export interface Reworked extends Step { round: number; carried: string[]; reworked: string[]; gave_up: Array<{ label: string; reason: string }> }

/** The rows of the device round a returns directory belongs to, by case: those of the directory given and of the other batches of the same round beside it. */
async function deviceRows(returnsDir: string): Promise<NonNullable<Awaited<ReturnType<typeof rowsOfRound>>>> {
  let index: unknown;
  try { index = JSON.parse(await readFile(join(returnsDir, 'index.json'), 'utf8')); } catch { throw ofKind({ kind: 'folder_changed', what: 'returns' }, new CallFailure('not_found', `--returns ${returnsDir} 里没有 index.json；写 download-returns.ts 存设备输出的那个目录`, '传入有效设备输出目录后重试')); }
  const jobs = isRecord(index) && Array.isArray(index.jobs) ? index.jobs.filter(isRecord) : [];
  const ran = ranJob(jobs);
  if (!ran) {
    const last = jobs.at(-1);
    const why = last && Array.isArray(last.missing_facts) ? last.missing_facts.filter(isRecord).map((f) => String(f.fact ?? '')).filter(Boolean).join('；') : '';
    throw new CallFailure('invalid_parameters', `${returnsDir} 里没有一轮测试执行的结果：这次测试执行没有发到设备${why ? `（${why.slice(0, 400)}）` : ''}，不算一轮测试执行，也不重新编写`, '按 missing_facts 处理后再重新提交或重开');
  }
  return (await rowsOfRound(returnsDir))!;
}

type Carried = Map<string, { autoid?: string; file?: string; sha256?: string; fidelity?: string }>;

function recordedAutoid(open: Record<string, unknown>): string | undefined {
  if (open.autoid === undefined) return undefined;
  if (typeof open.autoid !== 'string' || !open.autoid.trim()) throw ofKind({ kind: 'folder_changed', what: 'open' }, new CallFailure('invalid_parameters', '--open 里的 autoid 不能为空；--open 写 open-compile.ts 写的文件，不手改', '重新运行 open-compile.ts 生成创建运行记录'));
  return open.autoid.trim();
}

/** The Hub is still reading the manuals of the build: nothing was opened, and the same command asked again joins the reading. */
class StillReading extends Error {
  readonly payload: Record<string, unknown>;
  constructor(payload: Record<string, unknown>) { super(String(payload.said ?? '')); this.payload = payload; }
}
function stillReading(run: ToolRun): StillReading | null {
  if (run.code !== SYSEXITS.EX_TEMPFAIL) return null;
  let said: unknown;
  try { said = JSON.parse(run.stdout.trim().split(/\r?\n/).pop() ?? 'null'); } catch { return null; }
  return isRecord(said) && said.schema === 'open-compile-wait@1' ? new StillReading(said) : null;
}
function stepFailure(what: string, run: ToolRun, writingBatch?: number): CallFailure {
  const reason: Failure = run.failure ?? (unavailable(run) ? { kind: 'hub_failed' } : { kind: 'fault' });
  const code = (run.code >= 64 ? run.code : SYSEXITS.EX_DATAERR) as SysExitCode;
  const failure = new ExitFailure(code === SYSEXITS.EX_UNAVAILABLE ? 'temporarily_unavailable' : code === SYSEXITS.EX_NOPERM || code === SYSEXITS.EX_CONFIG ? 'permission_denied' : code === SYSEXITS.EX_TEMPFAIL ? 'occupied' : 'invalid_parameters', `${what}：${words(run) || '没有输出'}`, '按错误信息处理后重试', { exitCode: code, failure: writingBatch === undefined ? reason : { ...reason, writing_batch: writingBatch } });
  return run.turned_down ? Object.assign(failure, { turned_down: true as const }) : failure;
}

async function newPlanRun(state: PipelineState, open: Record<string, unknown>, base: string, exclude: string[], what: string, g: Gates, anew?: { exclude: string[]; booking?: string; bookingAcquired?: boolean; recompose?: boolean; opened?: string }, previousPlan?: string): Promise<{ target: string; planDir: string; openFile: string; booking?: string; recompose?: { run: string; dir: string } }> {
  const planDir = join(base, 'plan-run'), openFile = join(base, 'open-compile.json'), scopeFile = join(base, 'compile-scope.json');
  // A pack installed while the flow is at work: workbooks of two versions cannot be delivered together, and once a run of this compile is of the new version no
  // start would see that the pack changed. A start under the new pack takes the compile along as a whole (renew).
  const under = anew ? undefined : ((await readJson(join(state.plan_dir, 'run.json')).catch(() => null)) as { pack?: unknown } | null)?.pack;
  if (typeof under === 'string' && under.startsWith('case-compile@') && under !== GENERATOR) throw ofKind({ kind: 'pack_changed' }, new CallFailure('temporarily_unavailable', `这份编译是用 ${under.replace('@', ' ')} 开的，现在装的是 ${GENERATOR.replace('@', ' ')}，没有创建新的运行`, '再启动 compile-flow（参数不变），它带着已写好的自动化用例在新版本下接着做'));
  const autoid = recordedAutoid(open);
  // anew (renew): the cases the open record leaves out were left out by the flow under the pack before; only the launch's own stay out.
  // Of the cases the record leaves out those are kept out that the launch left out, and those this run does not take: a case that passed in an earlier round comes back for the delivery run.
  const had = new Set(state.cases.map((c) => c.autoid));
  const scope = recordedScope(open), left = [...new Set([...(anew ? anew.exclude : recordedExclude(open).filter((autoid) => !had.has(autoid) || exclude.includes(autoid))), ...exclude])];
  if (autoid && (scope || left.length)) throw ofKind({ kind: 'folder_changed', what: 'open' }, new CallFailure('invalid_parameters', '--open 里的 autoid 与 scope/exclude 互斥；--open 写 open-compile.ts 写的文件，不手改', '重新生成单一模式创建运行记录'));
  if (scope) { await mkdir(base, { recursive: true }); await writeFile(scopeFile, JSON.stringify(scope, null, 2) + '\n'); }
  // Under a new pack every plan is judged and run again, so it takes the executor's rule and profile as they are registered now: a compile that went on with
  // the ones it was opened with would write for an executor that has been replaced since. The inventory is the one of the booking.
  const names = anew ? (typeof open.version === 'string' && open.version ? ['--version', open.version] : []) : recordedNames(open), recomposed = state.recomposed_together ?? { run: String(open.recompose_run), record: String(open.recompose_record) };
  const opened = await g.run('case-compile', 'open-compile.ts', ['--hub', g.hub, '--judge', 'model', '--subject', subjectOf(open), '--product', String(open.product), '--build', String(open.build), ...(anew?.booking !== undefined ? ['--booking', anew.booking, ...(anew.bookingAcquired ? ['--booking-acquired', 'yes'] : [])] : ['--booking', String(open.booking), ...(typeof open.install_run === 'string' ? ['--install-run', open.install_run] : []), ...recordedBooking(open), ...(anew ? ['--booking-fallback', 'yes'] : [])]), ...names, ...(autoid ? ['--autoid', autoid] : [...(scope ? ['--scope', scopeFile] : []), ...(left.length ? ['--exclude', left.join(',')] : [])]), ...(anew?.recompose ? await recordedSpec(anew.opened ?? join(workRoot(state), 'open-compile.json')) : ['--recompose-run', recomposed.run, '--recompose-record', recomposed.record]), ...(previousPlan === undefined || open.plan_booking !== undefined ? [] : ['--previous-plan', previousPlan]), ...(!anew && wholeUnderWay(state) ? ['--whole', state.plan_run] : []), ...(anew?.recompose || state.recomposed_together === undefined ? [] : ['--quoted', state.plan_run]), '--out', openFile], `${g.token}\n`);
  if (opened.code !== 0 || !existsSync(openFile)) throw stillReading(opened) ?? stepFailure(`${what}没有开成`, opened);
  const newOpen = (await readJson(openFile)) as Record<string, unknown>;
  if (typeof newOpen.builds_unread === 'string') g.notes?.push(hostsUnread(newOpen.builds_unread));
  // A batch whose runs are not open yet takes the specification from this record (open-batch.ts), and one of a plan run alone names none.
  const first = newOpen.spec === undefined && open.spec === undefined && anew?.opened !== undefined ? await readJson(anew.opened).catch(() => null) : open, spec = isRecord(first) ? first.spec : undefined;
  if (newOpen.spec === undefined && Array.isArray(spec) && spec.length) { newOpen.spec = spec; await replaceFile(openFile, JSON.stringify(newOpen, null, 2) + '\n'); }
  // The Hub cuts the batches as it did before: one that was taken apart is listed by its parts again.
  if (!anew && state.cases.some((c) => c.part !== undefined)) await listParts(state, newOpen, openFile);
  const target = String(newOpen.plan_run ?? '');
  const booking = typeof newOpen.booking === 'string' && newOpen.booking ? newOpen.booking : undefined;
  if (!target || target === state.plan_run) throw new CallFailure('invalid_parameters', `open-compile.ts 没有给出新的脚本编写运行（看到 ${target || '空'}）`, '检查创建运行记录后重试');
  const history = join(dirname(state.plan_history?.[0]?.dir ?? state.plan_dir), HISTORY_DIRECTORY);
  const got = await g.run('case-compile', 'download-run.ts', ['--hub', g.hub, '--run', target, '--out', planDir, '--history-reuse', history], `${g.token}\n`);
  if (got.code !== 0 || !existsSync(join(planDir, 'run.json'))) throw stepFailure(`${what} ${target} 没有下载下来`, got);
  // A recomposition run opened with it: the batches open their own runs on it when their records are handed in.
  if (anew?.recompose) {
    const run = String(newOpen.recompose_run ?? ''), dir = join(base, 'recompose-run');
    if (!run || run === state.recompose_run) throw new CallFailure('invalid_parameters', `open-compile.ts 没有给出新的用例重组运行（看到 ${run || '空'}）`, '检查创建运行记录后重试');
    const taken = await g.run('recompose', 'download-run.ts', ['--hub', g.hub, '--run', run, '--out', dir], `${g.token}\n`);
    if (taken.code !== 0 || !existsSync(join(dir, 'run.json'))) throw stepFailure(`新的用例重组运行 ${run} 没有下载下来`, taken);
    return { target, planDir, openFile, ...(booking ? { booking } : {}), recompose: { run, dir } };
  }
  // The batches keep the runs they have of their own (their numbers do not change: functions/project.ts), and the new run sees
  // their cases as not handed in: what each batch's plan run holds of them is taken into the new run directory.
  // A batch whose recomposition run is open and whose plan run is not goes along as it is: its plan run is opened on the new run.
  const opening = readOpeningBatchRuns(openFileOf(state)), batches = readBatchRuns(openFileOf(state));
  if (opening.size > 0 && state.recomposed_together === undefined) {
    // The plan run of a batch judges the first merge of the batch, so it was opened without a case that waited for a ruling. Where this run takes such a case in, its batch gets a plan run that has it.
    // The open record of a round leaves out the cases that rest in it too, and those were there: for 91 of them six batches got a plan run each, and the renewal took four minutes longer.
    const resting = new Set(state.cases.filter((c) => !inRun(c)).map((c) => c.autoid)), waited = new Set(anew ? recordedExclude(open).filter((autoid) => !resting.has(autoid)) : []), wider = [...batches.keys()].filter((batch) => casesOfBatch(newOpen, batch).some((autoid) => waited.has(autoid)));
    for (const batch of wider) { const { late_run: _without, ...runs } = opening.get(batch)!; opening.set(batch, runs); }
    await writeBatchRuns(openFile, opening);
    for (const batch of wider) {
      const own = await g.run('case-compile', 'open-batch.ts', ['--hub', g.hub, '--open', openFile, '--batch', String(batch)], `${g.token}\n`);
      if (own.code !== 0) throw stepFailure(`${what} ${target} 的第 ${batch} 份没有开成`, own, batch);
    }
    for (const [batch, runs] of wider.length ? readBatchRuns(openFile) : batches) {
      const taken = await g.run('case-compile', 'refresh-late.ts', ['--hub', g.hub, '--run', target, '--dir', planDir, '--from', runs.late_run], `${g.token}\n`);
      if (taken.code !== 0) throw stepFailure(`${what} ${target} 取不到第 ${batch} 份重组后的用例`, taken, batch);
    }
  }
  return { target, planDir, openFile, ...(booking ? { booking } : {}) };
}

/** Writes into the open record of a round the batches with the parts the state has for their cases. */
async function listParts(state: PipelineState, open: Record<string, unknown>, openFile: string): Promise<void> {
  const parts = new Map(state.cases.map((c) => [c.autoid, c.part]));
  open.batches = withParts(batchRows(state, open), (autoid) => parts.get(autoid));
  await replaceFile(openFile, JSON.stringify(open, null, 2) + '\n');
}
/** The batches of the round. A compile that is one batch may be opened by a record that lists none. */
function batchRows(state: PipelineState, open: Record<string, unknown>): BatchRow[] {
  const rows = Array.isArray(open.batches) ? open.batches.filter(isRecord) : [];
  return rows.length ? rows : [{ batch: 1, total: 1, cases: state.cases.filter((c) => c.stage !== 'excluded' && inRun(c)).map((c) => c.autoid) }];
}
/** The highest number a batch or a part of the compile has. */
const lastNumber = (state: PipelineState, rows: readonly BatchRow[]): number => Math.max(1, ...rows.flatMap((one) => [Number(one.batch), Number(one.total ?? 1)]), ...state.cases.flatMap((c) => [c.batch ?? 1, c.part ?? 1]));
/** The open record of the round says which parts its batches are in: a command that was cut off after it had taken one apart wrote that record and not the state. That of a whole run that was given up has the workbooks of that run. */
function knowParts(state: PipelineState, open: Record<string, unknown>): void {
  if (givenUp(state)) return;
  for (const row of batchRows(state, open)) if (row.of !== undefined && Array.isArray(row.cases)) for (const c of state.cases) if (row.cases.includes(c.autoid)) c.part = Number(row.batch);
}

async function carryPlans(state: PipelineState, base: string, planDir: string, which: string[], g: Pick<Gates, 'run'>, from: { source: string; plans: string; into: string; advised?: string[] } = { source: state.plan_dir, plans: join(base, 'source-plans'), into: join(base, 'carried') }): Promise<Carried> {
  const advised = from.advised ?? state.cases.filter((c) => c.audit_advice !== undefined).map((c) => c.autoid);
  const carry = await g.run('case-compile', 'carry-plans.ts', ['--source', from.source, '--target', planDir, '--plans', from.into, '--source-plans', from.plans, ...which, ...(advised.length ? ['--advised', advised.join(',')] : [])]);
  if (carry.code !== 0) throw new CallFailure('invalid_parameters', `沿用没有做成：${words(carry)}`, '修正沿用条件后重试');
  const manifest = JSON.parse(carry.stdout.slice(carry.stdout.indexOf('{'))) as { carried?: Array<{ autoid?: string; file?: string; sha256?: string; fidelity?: string }> };
  return new Map((manifest.carried ?? []).map((row) => [String(row.autoid), row]));
}

async function switchRun(state: PipelineState, target: string, planDir: string, openFile: string): Promise<void> {
  (state.plan_history ??= []).push({ run: state.plan_run, dir: state.plan_dir });
  state.plan_run = target; state.plan_dir = planDir; state.open = openFile;
  const at = new Map((await itemFiles(planDir).catch((): Array<{ index: string; value: Record<string, unknown> }> => [])).map((row) => [String(row.value.id), row.index]));
  for (const c of state.cases) {
    const index = at.get(c.plan.item);
    if (index === undefined || index === c.plan.index) delete c.run_index; else c.run_index = index;
    // Both are of the round before: its collections, and a finished plan that is judged by its run. That of a case whose new plan waits for its audit is taken along when the case is taken up (takeUp).
    delete c.uncollected; if (!auditOpen(c.stop_kind)) delete c.finished;
  }
}

function checkOpen(state: PipelineState, open: Record<string, unknown>): void {
  if (open.plan_run !== state.plan_run) throw ofKind({ kind: 'folder_changed', what: 'open' }, new CallFailure('invalid_parameters', `--open 写这一轮用的 open-compile 文件（它的脚本编写运行应是 ${state.plan_run}）；新的那个由本工具开`, '传入当前轮次的创建运行记录'));
  for (const field of ['subject', 'product', 'build', 'booking', 'recompose_run', 'recompose_record']) if (typeof open[field] !== 'string' || !open[field]) throw ofKind({ kind: 'folder_changed', what: 'open' }, new CallFailure('invalid_parameters', `--open 不是 open-compile.ts 写的文件（缺 ${field}）`, '使用 open-compile.ts 写出的创建运行记录'));
  const autoid = recordedAutoid(open);
  const scope = recordedScope(open);
  const left = recordedExclude(open);
  if (autoid && (scope || left.length)) throw ofKind({ kind: 'folder_changed', what: 'open' }, new CallFailure('invalid_parameters', '--open 里的 autoid 不能和 scope 或 exclude 一起写；--open 写 open-compile.ts 写的文件，不手改', '重新生成单条创建运行记录'));
  recordedNames(open); recordedBooking(open);
}

// Carry the original scope and exclusions into the next round.
function recordedScope(open: Record<string, unknown>): { words: string; cases: string[] } | null {
  const scope = open.scope;
  if (scope === undefined) return null;
  if (!isRecord(scope) || typeof scope.words !== 'string' || !Array.isArray(scope.cases) || scope.cases.some((v) => typeof v !== 'string')) throw ofKind({ kind: 'folder_changed', what: 'open' }, new CallFailure('invalid_parameters', '--open 里的 scope 不是 {"words":"…","cases":[…]} 的形状；--open 写 open-compile.ts 写的文件，不手改', '重新生成创建运行记录'));
  return { words: scope.words, cases: scope.cases as string[] };
}
const RECORDED_NAMES = ['version', 'contract', 'inventory', 'profile'] as const;
function recordedNames(open: Record<string, unknown>): string[] {
  const options: string[] = [];
  for (const name of RECORDED_NAMES) {
    const value = open[name];
    if (name === 'version' && value === undefined) continue;
    if (name !== 'version' && (typeof value !== 'string' || !/^doc:doc:[a-z][a-z0-9-]{0,63}@[0-9a-f]{64}$/.test(value))) throw ofKind({ kind: 'folder_changed', what: 'open' }, new CallFailure('invalid_parameters', `--open 里的 ${name} 缺少冻结的文档修订，请使用本次开编译记录`, '重新开编译记录后重试'));
    if (typeof value !== 'string' || !value) throw ofKind({ kind: 'folder_changed', what: 'open' }, new CallFailure('invalid_parameters', `--open 里的 ${name} 不是版本线的名字；--open 写 open-compile.ts 写的文件，不手改`, '使用创建运行记录原件'));
    options.push(`--${name}`, value);
  }
  return options;
}
/**
 * The specification files the first recomposition run was opened with. Their bindings were checked then, and a launch that finds one of them changed starts from the
 * beginning. A rework and a renewal open a plan run alone and their records name no specification, so it is read from the record the compile was opened with.
 */
async function recordedSpec(opened: string): Promise<string[]> {
  const first = await readJson(opened).catch(() => null);
  if (!isRecord(first)) throw ofKind({ kind: 'folder_changed', what: 'open' }, new CallFailure('invalid_parameters', `--opened ${opened} 读不出最早的创建运行记录，不知道这次编译用了哪些规格书`, '传入这次编译最早的 open-compile 文件'));
  const spec = Array.isArray(first.spec) ? first.spec.filter((file): file is string => typeof file === 'string' && file !== '') : [];
  return spec.length ? ['--evidence', JSON.stringify(spec)] : [];
}
function recordedBooking(open: Record<string, unknown>): string[] {
  const acquired = open.booking_acquired;
  if (acquired === undefined) return [];
  if (acquired !== true) throw ofKind({ kind: 'folder_changed', what: 'open' }, new CallFailure('invalid_parameters', '--open 里的 booking_acquired 不是 true；--open 写 open-compile.ts 写的文件，不手改', '使用 open-compile.ts 写出的创建运行记录'));
  return ['--booking-acquired', 'yes'];
}
function recordedExclude(open: Record<string, unknown>): string[] {
  const left = open.exclude;
  if (left === undefined) return [];
  if (!Array.isArray(left) || left.some((v) => typeof v !== 'string')) throw ofKind({ kind: 'folder_changed', what: 'open' }, new CallFailure('invalid_parameters', '--open 里的 exclude 不是 autoid 的列表；--open 写 open-compile.ts 写的文件，不手改', '使用 open-compile.ts 写出的创建运行记录'));
  return left as string[];
}

/**
 * passed: the cases whose plan passed on the device as it is, where the state no longer says so. handedIn: the cases whose plan no audit has read to an end. They are judged whatever the carry found; one
 * that is among `cases` too has its plan carried first. `along`: those whose plan goes along, and `audited` those of them whose plan is audited again.
 */
async function takeCarried(state: PipelineState, cases: CaseState[], carriedBy: Carried, g: Gates, actions: Action[], passed: ReadonlySet<CaseState> = new Set(), handedIn: readonly CaseState[] = []): Promise<{ carried: string[]; regated: number; along: CaseState[]; audited: CaseState[] }> {
  const carried: string[] = [], regate: CaseState[] = [...handedIn];
  for (const c of cases) {
    const row = carriedBy.get(c.autoid);
    if (row?.file && row.sha256) {
      const plan = await readFile(row.file);
      await replaceFile(join('cases', c.k, 'plan', `${c.plan.index}.json`), plan);
      if (handedIn.includes(c)) continue;
      if (row.fidelity === 'stripped') { regate.push(c); continue; }
      const kept = join('cases', c.k, 'ready', `${c.plan.index}.json`);
      await replaceFile(kept, plan);
      c.ready_sha256 = await sha256File(kept); delete c.finished; carried.push(c.k); if (c.audit_advice === undefined) judgedAnew(c);
    } else if (!handedIn.includes(c)) regate.push(c);
  }
  for (const c of regate) {
    // Its audit was of the plan as the runs before read it. Counted on, a plan too long for the judge would find its blind audit used and go to a writer instead.
    await setAuditAside(c);
    if (handedIn.includes(c)) await boundToRecord(state, c);
    c.stage = 'writing'; c.audits = 0; delete c.audit_waits; delete c.ready_sha256; c.taken_along = true;
    const action = await writeEnded(state, c, g, true, passed.has(c) || c.device_passed === true, true);
    if (action) actions.push(action);
    // A plan that was ready is sent back by a check that is newer than it: that is for a writer to change, not the end of the case. One whose audit was not made is not sent back.
    if ((c.stage as Stage) === 'stopped' && c.carry !== undefined && !WAITS.has(c.stop_kind)) {
      if (c.again !== undefined && c.stop_kind !== undefined) c.again.sent_back = c.stop_kind;
      delete c.stopped; delete c.stop_kind;
      c.stage = 'accepted'; c.attempts.write = 0;
      c.carry = `Your plan was ${handedIn.includes(c) ? 'handed in' : 'ready'}, and the checks as they are now send it back: change what is named and keep the rest. The checks: ${c.carry}`;
    }
  }
  // A plan that the checks send back is none that goes along. An audit that still holds leaves no folder behind it (stillReleased), and one that is made again does.
  const along = [...new Set([...cases, ...handedIn])].filter((c) => c.stage === 'ready' || c.stage === 'auditing');
  return { carried, regated: regate.length, along, audited: along.filter((c) => regate.includes(c) && existsSync(join('cases', c.k, 'audit'))) };
}

/** A case that was out before a renewal took its plan in to run again (renew) is out as before where the plan did not run. Nobody writes for it, and the report says what kept it from running. */
function standsAsBefore(c: CaseState, closed: NonNullable<NonNullable<CaseState['again']>['closed']>, kept: NotAgain): void {
  for (const key of ['after_record', 'carry', 'stopped', 'stop_kind', 'audit_note', 'audit_refusal', 'ready_sha256', 'again'] as const) delete c[key];
  exclude(c, closed.why);
  if (closed.defect) c.device_defect = closed.defect;
  if (closed.gave_up !== undefined) c.gave_up = closed.gave_up;
  c.not_again = kept;
}
const exclude = (c: CaseState, why: string): void => {
  // Its runs, the user or the rules can close such a case. That its workbook was not sent, or that somebody gave no answer, says nothing against the closing that it had.
  const closed = c.again?.closed;
  if (closed !== undefined && why !== closed.why && !settledAs(why) && why !== CLOSING.ruled_defect && why !== STOPS.check_lacking) { standsAsBefore(c, closed, c.stop_kind ?? 'not_sent'); return; }
  c.stage = 'excluded'; c.excluded = why; delete c.pending; delete c.passed_in; delete c.whole; delete c.passed_before; delete c.failed_in;
  // A case that waits is taken up again with the plan that it has (takeUp), and what the runs of that have shown holds on.
  if (!WAITS.has(c.stop_kind)) delete c.again;
  // The user or its runs have settled what became of the case: no round to come and no call that is waited for brings it back.
  if (why === CLOSING.ruled_defect || why === CLOSING.device_defect) { delete c.stopped; delete c.stop_kind; delete c.next_round; delete c.waits_to_end; delete c.gave_up; }
  // What people are told goes with the closing: it is gone where the record of the case went to a new recomposition run and was accepted there.
  if (why === STOPS.check_lacking) { c.stopped = c.writer_said ?? lackingCause(c.lacks); c.stop_kind = 'check_lacking'; } else delete c.lacks;
};
const scopeCard = (): Promise<string> => readFile('scope.md', 'utf8').catch(() => '');
/** The closing a case is left out with, also while its record is on its way to a new recomposition run. */
const leftFor = (c: CaseState): string | undefined => (c.stage === 'excluded' ? c.excluded : c.after_record?.waits);
/**
 * Of these cases, those whose failure the user has ruled a defect of the device (functions/scope.ts), each with the words of the ruling. scope.md is read each time: a ruling holds from the next step that asks on, under every
 * version of the pack, and no longer than it stands there. The program finds no defect by itself, and an analysis that names the device is no ruling. The newest run of the case has to be a failure on the device: a pass
 * after it speaks for itself, and a run that sent the device nothing, or whose checks were given the replies of other commands, says nothing of it, and neither does one that was set aside with a whole run (whole_aside). Of a
 * case that is out for the ruling already that has been asked.
 */
async function ruledDefects(state: PipelineState, cases: readonly CaseState[]): Promise<Map<CaseState, string[]>> {
  const card = cases.length ? await scopeCard() : '';
  const ruled = new Map(cases.flatMap((c) => { const words = deviceDefectRulings(card, namesOf(c)); return words.length ? [[c, words] as const] : []; }));
  const newest = ruled.size ? await newestVerdicts(process.cwd(), roundDirectories(state), state.plan_dir, state.whole_aside) : null;
  for (const c of [...ruled.keys()]) if (leftFor(c) !== CLOSING.ruled_defect) {
    const last = newest!.get(c.autoid), found = last?.verdict === 'fail' ? (await rowsOfRound(last.returns))?.get(c.autoid) : undefined;
    if (!found || (await repliesOfOthers(found)).length) ruled.delete(c);
  }
  return ruled;
}
/**
 * Asked wherever a case could go to a writer again: one that is ruled on leaves with the user's words, whatever is being done for it. While it is in the run the compile is at it stops, and leaves with the run that is opened
 * without it (reopen). A plan that is ready stays: it runs as it is, and the rework after that asks again.
 */
async function endRuled(state: PipelineState): Promise<CaseState[]> {
  const open = state.cases.filter((c) => c.stage !== 'ready' && c.excluded !== CLOSING.ruled_defect && c.record_accepted !== false && c.after_record === undefined && c.hand_in === undefined);
  const ruled = await ruledDefects(state, open);
  for (const [c, words] of ruled) {
    c.defect_ruled = words;
    if (c.stage === 'excluded') exclude(c, CLOSING.ruled_defect); else stop(c, CLOSING.ruled_defect, 'defect_ruled');
  }
  return [...ruled.keys()];
}
/**
 * The round of the case ended without a run. The audit ended it: it sent the plan back twice, or once and the writer changed nothing. Or its two writers left nothing new, or a plan that the
 * checks refuse. Or the Hub judged the plan wrong at the merge. With a round left the case is written again in the next one, like a case that failed on the device. Until 2026-12-23 it left the compile with its rounds
 * to spare: of 59 plans that were sent back in one compile 21 were sent back again, and a writer that handed in a placeholder ended its case with two rounds left.
 */
const NO_RUN = new Map<StopKind | undefined, string>([['audit_refused', '没有通过独立审核'], ['plan_missing', '没有写出新自动化用例'], ['plan_refused', '没有通过检查'], ['hub_refused', '没有通过 Hub 检查']]);
const endsRound = (c: CaseState): boolean => c.stage === 'stopped' && NO_RUN.has(c.stop_kind);
const roundLeft = (c: CaseState): boolean => endsRound(c) && usedRounds(c) + 1 < MAX_ROUNDS;
/**
 * The call of the recomposer or the writer of a case brought no answer. That says nothing of the case and uses none of its rounds. It is not sent for again in the round: it goes along with the next round of the
 * others, and where there is none it gets one by itself, once, before the first delivery run. Kept until every workbook of the others had passed, such a case was never taken up where these used up their delivery runs.
 */
const UNSETTLED: ReadonlySet<StopKind | undefined> = new Set<StopKind>(['recompose_unanswered', 'write_unanswered']);
const goesAlong = (c: CaseState, cases: readonly CaseState[]): boolean => c.stage === 'stopped' && UNSETTLED.has(c.stop_kind) && !c.waits_to_end &&
  cases.some((one) => roundLeft(one) || one.stage === 'ready' && (inRun(one) || !c.taken_up));
/**
 * Before a round is reworked or opened anew. Where the workbooks of all the others have passed as a whole they need no other run, and nobody is there for such a case to go along with: it is taken up when that is
 * settled, in a workbook of its own (takeUp), and theirs are not run once more with it. So it is where the run of all cases comes next and each of the others has passed: that run waits for it.
 */
async function waitsForWhole(state: PipelineState): Promise<void> {
  const due = state.cases.filter((c) => UNSETTLED.has(c.stop_kind) && (c.stage === 'stopped' || c.next_round)), others = state.cases.filter((c) => c.stage === 'ready');
  if (!due.length || !others.length || state.cases.some((c) => roundLeft(c) || c.next_round && !due.includes(c))) return;
  const back = await lastRun(state);
  const ran: Ran = back === null ? new Map() : await rowsOfRound(back.dir) ?? new Map();
  if (wholeNext(state, others) ? passesOf(others, ran).size < others.length : (await settled(state, others, ran)).again.length > 0) return;
  for (const c of due) { c.waits_to_end = true; delete c.next_round; }
}
/** Whether a case that stopped is written again in the next round. Taken by a filter of all the cases. */
const hasNextRound = (c: CaseState, _at: number, cases: readonly CaseState[]): boolean => roundLeft(c) || goesAlong(c, cases);
const countRound = (c: CaseState): void => { const ended = c.stop_kind === 'audit_refused' ? 'audit_rounds' : 'unwritten_rounds'; c[ended] = (c[ended] ?? 0) + 1; };
/** Such cases as a message names them, by what ended their round. */
const withoutRun = (cases: readonly CaseState[]): string => ([...NO_RUN, ['recompose_unanswered', '重组没有得到回答'], ['write_unanswered', '编写没有得到回答']] as const)
  .map(([kind, why]) => [why, cases.filter((c) => c.stop_kind === kind)] as const).filter(([, rows]) => rows.length).map(([why, rows]) => `${why}的 ${rows.length} 条（${rows.map((c) => c.k).join('、')}）`).join('、');
/** Such a case in its next round. `carry` is what its new writer is told; the one rewrite after an audit and the one further writer of a round are open again. */
function beginNextRound(c: CaseState): void {
  if (UNSETTLED.has(c.stop_kind)) c.taken_up = true;
  else {
    countRound(c);
    (c.review ??= []).push(c.stop_kind === 'audit_refused' ? `上一轮的自动化用例没有通过审核，这一轮带着原因重新编写${c.audit_refusal === undefined ? '' : `（${stepsFound(c.audit_refusal)}）`}` : `上一轮${c.stop_kind === 'plan_missing' ? '没有写出新的自动化用例' : `写好的自动化用例${NO_RUN.get(c.stop_kind)}`}，这一轮重新编写`);
  }
  c.stage = c.stop_kind === 'recompose_unanswered' ? 'queued' : 'accepted';
  delete c.next_round; delete c.excluded; delete c.stopped; delete c.stop_kind; delete c.audit_rewrite; delete c.write_again; delete c.again;
}
/** A case that begins its rounds anew: nothing of those behind it counts any more, nor what was noted within one. Its history stays. */
function newRounds(c: Partial<CaseState>): void {
  if (c.unsettled_rounds !== undefined) c.unsettled_rounds = 0;
  delete c.device_rounds; delete c.unsent_rounds; delete c.misread_rounds; delete c.audit_rounds; delete c.unwritten_rounds; delete c.volume_fails; delete c.gave_up;
  delete c.audit_rewrite; delete c.write_again; delete c.first_findings; delete c.left_nothing; delete c.advised; delete c.had_passed;
}
type Ran = Awaited<ReturnType<typeof deviceRows>>;
/** The rows of a round, with those of the cases that had failed in it before the rest was opened anew. */
async function withFailedBefore(state: PipelineState, ran: Ran): Promise<Ran> {
  const rows: Ran = new Map(ran);
  for (const c of state.cases) { const found = c.failed_in === undefined ? undefined : (await rowsOfRound(c.failed_in))?.get(c.autoid); if (found) rows.set(c.autoid, found); }
  return rows;
}
/** The plan run in which the plans were judged that these returns are of. */
async function judgedIn(state: PipelineState, returns: { dir: string; index: Record<string, unknown> }): Promise<string> {
  const round = dirname(returns.dir), run = [...(state.plan_history ?? []), { run: state.plan_run, dir: state.plan_dir }].findLast((one) => roundDirectory(one.dir) === round)?.run ?? state.plan_run;
  return (typeof returns.index.run === 'string' ? await judgedPlanRun(round, run, returns.index.run) : null) ?? run;
}
/** The conflict that the analysis of a run gave as the cause, from the folder of its notes. */
async function conflictNamed(c: CaseState, notes: string | undefined): Promise<Record<string, unknown> | undefined> {
  const kept = notes === undefined ? null : await readJson(join(notes, `${c.plan.index}.json`)).catch(() => null), note = isRecord(kept) && isRecord(kept.cases) ? kept.cases[c.autoid] : undefined;
  return isRecord(note) && endsForConflict(String(note.attribution)) && isRecord(note.author_conflict) ? note.author_conflict : undefined;
}
/**
 * Whether a conflict takes from a case the rounds it has left. One with the manual does not: the test case decides, and the manual is a reference (decision 254). One with a specification does when the analysis of the run
 * before named the same sentence of the test case. One analysis alone is wrong too often for that: of the three cases of one compile that it would have taken out for a line of a specification, two passed later.
 */
async function conflictSettled(c: CaseState, notes: string | undefined): Promise<boolean> {
  const named = await conflictNamed(c, notes);
  return named !== undefined && quotesSpecification(String(named.reference)) && (await conflictNamed(c, c.prior?.at(-1)?.notes))?.author === named.author;
}
/**
 * Of the cases that failed in a run that is back, those whose analysis sets a sentence of the test case against one of the manual or a bound specification, both quotes checked, each with its closing. Where that sentence and
 * the device both say that it is not supported, the case ends with that. Any other ends with the conflict, and nobody is asked.
 */
async function inConflict(state: PipelineState, cases: readonly CaseState[], ran: Ran, notesDir: string | undefined, g: Pick<Gates, 'hub' | 'token'>): Promise<Map<CaseState, string>> {
  const failed = await Promise.all(cases.map(async (c) => {
    const batch = ran.get(c.autoid)!;
    return { autoid: c.autoid, index: c.plan.index, round: (c.prior?.length ?? 0) + 1, planRun: await judgedIn(state, batch), returns: batch.index };
  }));
  const held = await reworkConflicts({ hub: g.hub, token: g.token, planRun: state.plan_run, recomposeRun: state.recompose_run, notesDir, failed });
  const out = new Map<CaseState, string>();
  for (const c of cases) if (held.has(c.autoid)) {
    if (shownUnsupported(await noteOfRound(c, notesDir!))) out.set(c, CLOSING.unsupported);
    else if (usedRounds(c) >= MAX_ROUNDS || await conflictSettled(c, notesDir)) out.set(c, CLOSING.author_conflict);
  }
  return out;
}
/**
 * Of the cases that are to leave for a conflict or as not supported, each with that closing, those the user has not decided on (decidedOn). scope.md is read each time. A case with a decision goes on by it as long as it has
 * rounds, for the tasks of its writers and its analysts have it: it is not left to the user for what the user has decided.
 */
async function notDecided(leaving: ReadonlyMap<CaseState, string>): Promise<Map<CaseState, string>> {
  const card = leaving.size ? await scopeCard() : '';
  return new Map([...leaving].filter(([c, why]) => !decidedOn(c, why, card)));
}
/** The verdicts of one run by case, from the directory of its returns. */
async function verdictsOf(returnsDir: string): Promise<Map<string, string>> {
  const index = await readJson(join(returnsDir, 'index.json')).catch(() => null), ran = isRecord(index) && Array.isArray(index.jobs) ? ranJob(index.jobs.filter(isRecord)) : undefined;
  return new Map((Array.isArray(ran?.rows) ? ran.rows.filter(isRecord) : []).map((row) => [String(row.item), String(row.verdict)]));
}
/**
 * Which cases are delivered from a run that is over, with the returns of that run, and which have to run once more. Each batch, or part of one, is a workbook of its own. One that
 * passed with exactly the cases the batch still has is what is delivered: another run of it could only take from it (6 of 153 plans that had passed did not when
 * they ran again). `ran` is the run that has just come back.
 */
async function settled(state: PipelineState, cases: readonly CaseState[], ran: Ran): Promise<{ whole: Map<CaseState, string>; again: CaseState[] }> {
  // A workbook that passed before a renewal was made by the pack before.
  const passedIn = (c: CaseState): string | undefined => { const found = ran.get(c.autoid); return found ? (found.row.verdict === 'pass' ? found.dir : undefined) : c.passed_before === undefined ? c.passed_in : undefined; };
  // Nor is one delivered of which a case has run since and did not pass there (`holds` in functions/delivery.ts): a plan that ran again as it is can count as passed behind a run that says nothing.
  const whole = new Map<CaseState, string>(), newest = once(() => newestVerdicts(process.cwd(), roundDirectories(state), state.plan_dir, state.whole_aside)), since = async (c: CaseState): Promise<boolean> => !ran.has(c.autoid) && ((await newest()).get(c.autoid)?.verdict ?? 'pass') !== 'pass';
  for (const batch of Map.groupBy(cases, (c) => c.part ?? c.batch).values()) {
    const [dir, ...others] = new Set(batch.map(passedIn));
    if (dir === undefined || others.length) continue;
    const verdicts = await verdictsOf(dir);
    if (verdicts.size === batch.length && batch.every((c) => verdicts.get(c.autoid) === 'pass') && !(await Promise.all(batch.map(since))).some(Boolean)) for (const c of batch) whole.set(c, dir);
  }
  return { whole, again: cases.filter((c) => !whole.has(c)) };
}
/**
 * Of these cases, those that have passed with the plan they have, each with the returns of that run: the one that has just come back (`ran`), or an earlier one, also under an earlier version of the pack. Where a plan ran again as it is its last run can
 * be one that says nothing, and the case is noted with the run that it had passed in.
 */
const passesOf = (cases: readonly CaseState[], ran: Ran): Map<CaseState, string> => new Map(cases.flatMap((c) => { const found = ran.get(c.autoid), dir = c.passed_in ?? (found ? (found.row.verdict === 'pass' ? found.dir : undefined) : c.passed_before); return dir === undefined ? [] : [[c, dir] as const]; }));
/** The workbook that a case shares with the others of its batch, or of the part of it. */
const bookOf = (c: CaseState): number => c.part ?? c.batch ?? 1;
/** Whether the run of all cases comes next when each of these has passed (functions/whole-run.ts): they are more than one batch, and there has been none. No batch runs as a whole before it. */
const wholeNext = (state: PipelineState, cases: readonly CaseState[]): boolean => state.whole === undefined && state.volume === undefined && new Set(cases.map(bookOf)).size > 1;
/** The cases that would run together now, each with its plan. */
const readyPlans = (state: PipelineState): string => JSON.stringify(state.cases.flatMap((c) => (c.stage === 'ready' ? [[c.k, c.ready_sha256 ?? '']] : [])));
/** The cases keep the runs they passed in, and wait for the run of all of them. */
function keepPasses(passes: ReadonlyMap<CaseState, string>): void { for (const [c, dir] of passes) { c.passed_in = dir; c.device_passed = true; } }
/** The plan run each finished plan was judged in last: the one the compile is at, or the newest that has a case which was not in it. */
async function sourcesOf(state: PipelineState, cases: readonly CaseState[], elsewhere: ReadonlySet<CaseState>): Promise<Map<string, CaseState[]>> {
  const dirs = [state.plan_dir, ...(state.plan_history ?? []).map((row) => row.dir).reverse()], held = new Map<string, Set<string>>(), out = new Map<string, CaseState[]>();
  if (elsewhere.size) for (const dir of dirs) if (!held.has(dir)) held.set(dir, new Set((await itemFiles(dir).catch((err: NodeJS.ErrnoException): Array<{ index: string; value: Record<string, unknown> }> => { if (err.code === 'ENOENT') return []; throw err; })).map((row) => String(row.value.id))));
  for (const c of cases) {
    const dir = elsewhere.has(c) ? dirs.find((one) => held.get(one)!.has(c.plan.item)) ?? state.plan_dir : state.plan_dir;
    out.set(dir, [...(out.get(dir) ?? []), c]);
  }
  return out;
}

async function stageCarriedRun(
  state: PipelineState, open: Record<string, unknown>, base: string, exclude: string[], label: string,
  members: CaseState[], carryArgs: string[], g: Gates, prepareExtra?: () => Promise<void>, previousPlan?: string, elsewhere: ReadonlySet<CaseState> = new Set(),
): Promise<{ opened: { target: string; planDir: string; openFile: string }; carriedBy: Carried }> {
  await mkdir(base, { recursive: true });
  try {
    const opened = await newPlanRun(state, open, base, exclude, label, g, undefined, previousPlan);
    const carriedBy: Carried = new Map(), sources = await sourcesOf(state, members, elsewhere);
    if (prepareExtra) await prepareExtra();
    for (const [index, [source, cases]] of [...sources].entries()) {
      const plans = join(base, index ? `source-plans-${index + 1}` : 'source-plans'), into = join(base, index ? `carried-${index + 1}` : 'carried');
      await mkdir(plans, { recursive: true });
      for (const c of cases) await copyFile(join('cases', c.k, 'ready', `${c.plan.index}.json`), join(plans, `${c.plan.index}.json`));
      for (const [autoid, row] of await carryPlans(state, base, opened.planDir, carryArgs, g, { source, plans, into })) carriedBy.set(autoid, row);
    }
    return { opened, carriedBy };
  } catch (error) {
    await rm(base, { recursive: true, force: true });
    throw error;
  }
}

/**
 * The plan of a case as it ran, beside the run that it goes into the history with. The writer reads it with its long names as the length placeholders they were made from: a name read from expanded text is copied by hand, and a hand-copied length
 * goes wrong unnoticed. The other copies keep their bytes. The plan is stamped with the run it was judged in before it went to the devices, which is the run its job names: the plan run of the case's batch when the round ran in batches, by the
 * round's own merge record. The brief of the next round pairs the plan with the device returns by this run and refuses a pair that differs.
 */
async function keepPlan(state: PipelineState, c: CaseState, ran: Ran, plans: string): Promise<void> {
  await mkdir(plans, { recursive: true });
  await writeFile(join(plans, `${c.plan.index}.json`), collapseJsonText(planText({ ...((await readJson(readyFile(c))) as Record<string, unknown>), plan_run: await judgedIn(state, ran.get(c.autoid)!) })));
}
/** What the writers of these cases are given of the run they failed in, kept before the new run is opened: the plans that ran, and what the self-check says beside a pass of each. */
async function keepRan(state: PipelineState, cases: readonly CaseState[], ran: Ran, plans: string, g: Gates): Promise<Map<CaseState, string[]>> {
  const noticed = new Map<CaseState, string[]>();
  for (const c of cases) {
    await keepPlan(state, c, ran, plans);
    const checked = await g.run('case-compile', 'check-plan.ts', ['--file', join('cases', c.k, 'plan', `${c.plan.index}.json`), '--run', state.plan_dir]).catch(() => null);
    try { const said: unknown = JSON.parse(checked?.stdout.trim().split(/\r?\n/).pop() ?? 'null'); if (isRecord(said) && Array.isArray(said.advice)) noticed.set(c, said.advice.filter((line): line is string => typeof line === 'string').slice(0, 4)); } catch { }
  }
  return noticed;
}
/** Puts the run a case comes back from into its history. The plan failed there, and that ends the count of its runs that came to no conclusion. */
function addRun(c: CaseState, run: NonNullable<CaseState['prior']>[number]): void { (c.prior ??= []).push(run); delete c.unsettled_rounds; }
interface RunKept { ran: Ran; plans: string; notesDir: string | undefined; misread?: ReadonlyMap<CaseState, string[]> }
/** The run a case comes back from, as its history has it: the plan that ran, the device returns and the analysis. Gives the folder of the analysis, where there is one. A plan that ran again as it is has each of its failures there already. */
async function intoHistory(c: CaseState, from: RunKept): Promise<string | undefined> {
  const had = c.prior?.find((one) => join(one.returns) === join(from.ran.get(c.autoid)!.dir));
  if (had) return had.notes;
  const notes = from.notesDir && existsSync(join(from.notesDir, `${c.plan.index}.json`)) ? from.notesDir : undefined;
  const kept = notes ? await readJson(join(notes, `${c.plan.index}.json`)).catch(() => null) : null;
  const cause = isRecord(kept) && isRecord(kept.cases) && isRecord(kept.cases[c.autoid]) ? (kept.cases[c.autoid] as Record<string, unknown>).attribution : undefined;
  addRun(c, { plans: from.plans, returns: from.ran.get(c.autoid)!.dir, ...(notes ? { notes } : {}), ...(isAttribution(cause) ? { attribution: cause } : {}), ...(from.misread?.has(c) ? { misread: true as const } : {}) });
  return notes;
}
/** The last run in the history of a case with the answer that its plan is at fault, in the place of its analysis. Gives the folder of that. */
async function layOnPlan(c: CaseState, fault: PlanFault): Promise<string> {
  const notes = join('cases', c.k, PLAN_FAULT_DIRECTORY), round = c.prior!.length;
  await mkdir(notes, { recursive: true });
  await replaceFile(join(notes, `${c.plan.index}.json`), JSON.stringify({ round, cases: { [c.autoid]: { ...faultNote(fault), round } } }, null, 2) + '\n');
  Object.assign(c.prior!.at(-1)!, { notes, attribution: 'producer_error' });
  return notes;
}
/**
 * Each of these cases goes back to its writer with the plan that ran, its device returns and its analysis. `said` is what became of the run. `faults`: the answer that the plan itself is at fault takes the place of the analysis that had laid the
 * failure on the device (functions/plan-fault.ts). `settled`: those whose plan does not run again as it is (waysOf).
 */
async function backToWriters(state: PipelineState, cases: readonly CaseState[], from: RunKept & { noticed: ReadonlyMap<CaseState, string[]>; faults?: ReadonlyMap<CaseState, PlanFault>; settled?: ReadonlySet<CaseState>; said: (c: CaseState) => string | Promise<string> }): Promise<void> {
  for (const c of cases) {
    const own = await intoHistory(c, from), fault = from.faults?.get(c), notes = fault ? await layOnPlan(c, fault) : own;
    if (from.settled?.has(c)) c.prior!.at(-1)!.settled = true;
    delete c.again;
    c.stage = 'accepted'; c.attempts.write = 0; delete c.ready_sha256; delete c.pending;
    await giveBackRun(state, c);
    const facts = from.noticed.get(c) ?? [], hints = notes ? await readJson(join(dirname(notes), 'analysis', `${c.plan.index}.hints.json`)).catch(() => null) : null;
    // That a finding names no line which shows the function at work is no matter of the plan.
    const left = isRecord(hints) && Array.isArray(hints.left_out) ? hints.left_out.filter((line): line is string => typeof line === 'string' && !line.startsWith(`${IN_FORCE}: `)) : [];
    c.carry = `${[await from.said(c), sameAgain(c)].filter(Boolean).join('. ')}${left.length ? `. Left out of the failure analysis because it did not hold: ${left.join('; ')}` : ''}${facts.length ? `. Plan check observations: ${facts.join('; ')}` : ''}`.slice(0, NOTE_CHARS);
  }
}

/** The run that came back last in this round. There is none in the round of a whole run that was given up: each case is back at the run it had passed in before (leaveWhole), and that one says nothing of it. */
const lastRun = async (state: PipelineState): ReturnType<typeof latestReturns> => (givenUp(state) ? null : latestReturns(roundDirectory(state.plan_dir)));
/** What the devices said of the round that is back and has not been reworked. Null where nothing of it is here. */
async function roundBack(state: PipelineState): Promise<Ran | null> {
  const returned = await lastRun(state), latest = returned === null ? null : await rowsOfRound(returned.dir);
  return latest === null && !state.cases.some((c) => c.failed_in !== undefined) ? null : withFailedBefore(state, latest ?? new Map());
}
// 3.43.0 did not note which run was the last one, and opened none after it.
const givenUp = (state: PipelineState): boolean => state.whole?.result !== undefined && state.whole.n > 0 && (state.whole.last ?? state.plan_run) === state.plan_run;
/** Whether the cases run in one workbook now, or are about to: until every one of them has passed there, or the run is given up. */
const wholeUnderWay = (state: PipelineState): WholeRun | undefined => (state.whole !== undefined && state.whole.result === undefined ? state.whole : undefined);
/** `anew` are the cases of the delivery run that are written again, with what their writers are given. */
async function openVolume(state: PipelineState, open: Record<string, unknown>, inPlay: CaseState[], out: CaseState[], why: (c: CaseState) => string, g: Gates, done: (message: string) => Reworked, ran: Ran = new Map(), once: readonly CaseState[] = [], previousPlan?: string, anew: Pick<RunKept, 'notesDir' | 'misread'> & { cases: readonly CaseState[]; faults?: ReadonlyMap<CaseState, PlanFault>; said: (c: CaseState, otherwise: string) => Promise<string> } = { cases: [], notesDir: undefined, said: async (_c, otherwise) => otherwise }): Promise<Reworked> {
  const left = inPlay.filter((c) => !out.includes(c));
  if (!left.length) { for (const c of out) exclude(c, why(c)); return done(`共有 ${state.cases.length} 条，全部未通过测试执行，没有可交付的自动化用例`); }
  const { whole, again: members } = await settled(state, left, ran);
  const settle = (): void => { for (const c of left) { const dir = whole.get(c); delete c.passed_before; delete c.had_passed; if (dir === undefined) { delete c.passed_in; delete c.whole; } else { c.passed_in = dir; c.whole = true; } } };
  if (!members.length) {
    for (const c of out) exclude(c, why(c));
    settle();
    state.volume = { n: state.volume?.n ?? 0, result: 'passed' };
    return { ...done(`交付用的自动化用例 Excel 都已经整份测试执行正确：${left.length} 条，没有要再执行的${out.length ? `（${out.length} 条不放进：${out.map((c) => c.k).join('、')}）` : ''}`), ...(wholeUnderWay(state) ? brought('whole_passed', { cases: left.length }) : {}) };
  }
  // The directory is the first that is free, as a rework and a reopen take theirs: a compile that went on under a newer pack has the volumes of the pack before.
  const n = (state.volume?.n ?? 0) + 1;
  let at = n;
  while (existsSync(join(workRoot(state), `deliver-${at}`))) at++;
  const base = join(workRoot(state), `deliver-${at}`);
  const excluded = [...state.cases.filter((c) => c.stage === 'excluded'), ...out, ...whole.keys()].map((c) => c.autoid);
  const carryArgs = [...(excluded.length ? ['--exclude', excluded.join(',')] : []), ...(anew.cases.length ? ['--rework', anew.cases.map((c) => c.autoid).join(',')] : [])], plans = join(base, 'prior-plans');
  let noticed: ReadonlyMap<CaseState, string[]> = new Map();
  const { opened, carriedBy } = await stageCarriedRun(state, open, base, excluded, '交付用的测试执行的脚本编写运行', members, carryArgs, g, anew.cases.length ? async () => { noticed = await keepRan(state, anew.cases, ran, plans, g); } : undefined, previousPlan, new Set(members.filter((c) => !inRun(c))));
  await switchRun(state, opened.target, opened.planDir, opened.openFile);
  state.volume = { n };
  const together = wholeUnderWay(state);
  if (together) together.n++;
  for (const c of out) exclude(c, why(c));
  settle();
  await backToWriters(state, anew.cases, { ran, plans, notesDir: anew.notesDir, noticed, ...(anew.misread ? { misread: anew.misread } : {}), ...(anew.faults ? { faults: anew.faults } : {}), said: (c) => anew.said(c, together ? 'This case passed in an earlier run, and failed in the run of the workbook that is to be delivered' : 'The plan of this case passed in an earlier run, and failed twice in the whole workbook') });
  const actions: Action[] = [];
  const { carried, regated } = await takeCarried(state, members.filter((c) => !anew.cases.includes(c)), carriedBy, g, actions);
  if (anew.cases.length) await fill(state, g, actions, (c, error) => stop(c, `交付用的测试执行的编写任务没有生成：${error instanceof Error ? error.message : String(error)}`, 'task_not_made'));
  const step = summary(state, actions);
  const list = (cases: readonly CaseState[]): string => cases.map((c) => c.k).join('、');
  const message = together ? step.message
    : `第 ${n} 次交付用的测试执行：${out.length ? `${out.length} 条不放进自动化用例 Excel（${list(out)}），` : ''}${once.length ? `${once.length} 条第一次没有通过，连同它那一份再执行一次（${list(once)}），` : ''}${anew.cases.length ? `${anew.cases.length} 条以前通过过、整份执行两次没有通过，重新编写（${list(anew.cases)}），` : ''}${whole.size ? `${whole.size} 条所在的 Excel 已经整份通过，不再执行，` : ''}${carried.length} 条已原样沿用到新开的脚本编写运行 ${opened.target}（${opened.openFile}）${regated ? `，${regated} 条重新检查和审核` : ''}。${step.message}`;
  return { ...step, message, ...(together ? brought('whole_begun', { n: together.n, cases: members.length, books: new Set(members.map((c) => c.part)).size, rewritten: some(anew.cases), left_out: some(out), passed: whole.size }) : {}), round: n, carried, reworked: anew.cases.map((c) => c.k), gave_up: out.filter((c) => c.gave_up).map((c) => ({ label: `${c.k} ${c.autoid}`, reason: c.gave_up! })) };
}

/**
 * The accepted records of every batch in one recomposition run. From the second batch on a batch has a run of its own (functions/batch-runs.ts), and a plan run reads the records of one run alone. The run is opened once, for the first
 * whole run, and the compile is at it from then on. Why there is no run of all cases, where the Hub does not take the records as they are or gives twice no judgement of them; null where it has them. Between the two times the caller waits
 * (`again`), for a Hub that is short of time or room for a moment judges the same records later. It reads 1,024 places for one hand-in at the most, and the records of a large mind map can have more: that is so at each launch, and a compile whose
 * cases had all passed never came to its end.
 */
async function recomposeTogether(state: PipelineState, open: Record<string, unknown>, needed: readonly CaseState[], g: Gates): Promise<{ kind: 'refused' | 'unjudged'; said: string } | { again: number } | null> {
  const opened = await g.run('case-compile', 'open-batch.ts', ['--hub', g.hub, '--open', openFileOf(state), '--whole', 'yes'], `${g.token}\n`), said: unknown = opened.code === 0 ? JSON.parse(opened.stdout.trim().split(/\r?\n/).pop() ?? 'null') : null;
  if (!isRecord(said) || typeof said.recompose_run !== 'string' || typeof said.recompose_record !== 'string') { if (opened.turned_down) return { kind: 'refused', said: words(opened) }; throw stillReading(opened) ?? stepFailure('全部用例的用例重组运行没有开成', opened); }
  const directory = `${submitDir(state)}-whole`, run = said.recompose_run;
  await mkdir(directory, { recursive: true });
  for (const c of state.cases) {
    const name = `${c.recompose.index}.json`, file = [acceptedDir(state), state.records_dir].map((dir) => join(dir, name)).find((path) => existsSync(path));
    if (recordAccepted(c) && file !== undefined) await replaceFile(join(directory, name), await readFile(file));
  }
  const answers_before = await answerNames(directory), sent = await g.run('recompose', 'submit-records.ts', ['--hub', g.hub, '--run', run, '--model', state.model, '--records', directory, '--partial', 'yes'], `${g.token}\n`);
  if (unavailable(sent)) throw stepFailure('Hub 没有确认收到全部用例的重组记录', sent);
  const answer = await hubAnswer(sent, { run, directory, sha256: '', answers_before }), left = needed.map((c) => recordStatus(answer, c.recompose.item)).filter((status) => !status.satisfied), refused = left.find((status) => status.judged), asked = state.together_asked === run;
  // An answer without a word on them is a Hub that is not well, and the next launch asks again.
  if (!refused && left.length && answer === null) throw new ExitFailure('temporarily_unavailable', `Hub 没有检查完全部用例的重组记录（${left[0]!.seen}）`, '稍后用同一命令重试', { exitCode: SYSEXITS.EX_UNAVAILABLE, failure: { kind: 'hub_failed' } });
  delete state.together_asked;
  if (refused) return { kind: 'refused', said: refused.said || refused.seen };
  if (left.length && asked) return { kind: 'unjudged', said: left[0]!.said || left[0]!.seen };
  if (left.length) { state.together_asked = run; return { again: left.length }; }
  (state.recompose_history ??= []).push({ run: state.recompose_run, dir: state.recompose_dir, records: state.records_dir });
  state.recompose_run = run; state.recomposed_together = { run, record: said.recompose_record, before: [String(open.recompose_record), ...[...readBatchRuns(openFileOf(state)).values()].map((runs) => runs.recompose_record)] };
  return null;
}
const readyFile = (c: CaseState): string => join('cases', c.k, 'ready', `${c.plan.index}.json`);
/** The draft of a plan that is kept as it had passed before the run of all cases. */
const wholeDraft = (plan: string): string => join(dirname(plan), 'source', basename(plan));
/** The counts that make up the rounds a case has used (usedRounds). */
const COUNTED = ['device_rounds', 'audit_rounds', 'unwritten_rounds'] as const;
/**
 * What becomes of the whole run where it does not pass: the cases are back at the runs they had passed in before, with the plans that passed there (asBatches goes on from there). A workbook of several that has passed as a whole stays, with
 * all the cases that went into it: where one has left, it would be lost although it had passed.
 */
async function leaveWhole(state: PipelineState, result: NonNullable<WholeRun['result']>, why?: NotWhole, ran: Ran = new Map()): Promise<void> {
  const run = state.whole!, went = state.cases.filter((c) => run.apart[c.k] !== undefined), partOf = (c: CaseState): number => run.apart[c.k]!.part, { whole } = await settled(state, went.filter((c) => c.stage === 'ready'), ran);
  const passed = new Set([...whole.keys()].map(partOf).filter((part) => went.every((c) => partOf(c) !== part || whole.has(c))));
  for (const [c, dir] of whole) { c.passed_in = dir; c.whole = true; }
  for (const c of went) {
    const was = run.apart[c.k]!;
    // What the runs of a case showed of the device ends it here too.
    if (passed.has(partOf(c)) || c.stage === 'excluded' && c.excluded === CLOSING.device_defect) continue;
    if (c.defect_ruled?.length) (run.ruled ??= {})[c.k] = c.defect_ruled;
    const plan = await readFile(was.plan);
    for (const file of [readyFile(c), writerFile(c)]) { await mkdir(dirname(file), { recursive: true }); await replaceFile(file, plan); }
    // A run of all cases that an earlier version began kept no draft.
    if (existsSync(wholeDraft(was.plan)) || run.written.includes(c.k)) await takeDraft(c, wholeDraft(was.plan));
    for (const key of ['excluded', 'stopped', 'stop_kind', 'gave_up', 'defect_ruled', 'lacks', 'next_round', 'waits_to_end', 'failed_in', 'passed_before', 'volume_fails', 'carry', 'left_nothing', 'pending', 'audit_waits', 'audit_note', 'audit_refusal', 'audit_rewrite', 'first_findings', 'write_again', 'hub_refused', 'taken_up', 'part'] as const) delete c[key];
    c.stage = 'ready'; c.ready_sha256 = digestOf(plan); c.passed_in = was.passed_in; c.device_passed = true; await noteAdvice(c); if (was.went_back !== undefined) c.went_back = was.went_back;
    delete c.whole; if (was.before) c.passed_before = was.passed_in;
    if (was.part_before !== undefined) c.part = was.part_before;
    // The rounds it used since are those of the run that is given up, and go with it.
    for (const key of COUNTED) { const used = run.used?.[c.k]?.[key]; if (used === undefined) delete c[key]; else c[key] = used; }
  }
  const stays = new Set(await Promise.all([...new Set([...whole].flatMap(([c, dir]) => (passed.has(partOf(c)) ? [dir] : [])))].map(async (dir) => { const index = await readJson(join(dir, 'index.json')); return isRecord(index) ? String(index.run) : ''; })));
  state.whole_aside = [...new Set([...(state.whole_aside ?? []), ...[...await wholeMerges(state)].filter((merge) => !stays.has(merge))])];
  run.result = result;
  if (run.n) run.last = state.plan_run;
  if (why) run.why = why;
  // Where one of its workbooks has passed the run was on the devices, also where the Hub refused another one before that had run.
  if (passed.size) { run.passed = passed.size; run.not_passed ??= 1; }
}
/**
 * There is no run of all cases, or none any more: each batch that has not passed as a whole runs so now, and that is what is delivered. One that has passed so does not run again, unless that was under an earlier version of the pack: only
 * workbooks of one version are delivered together. `ended`: what came of the run of all cases; people are told with it whether anything runs now (`to_run`).
 */
async function asBatches(state: PipelineState, open: Record<string, unknown>, g: Gates, ended: { came: Came[] }, ran: Ran = new Map()): Promise<Reworked> {
  delete state.volume;
  const ready = state.cases.filter((c) => c.stage === 'ready'), step = await openVolume(state, open, ready, [], () => '', g, (message) => ({ ...summary(state, []), message, round: state.volume?.n ?? 0, carried: [], reworked: [], gave_up: [] }), ran);
  return { ...step, came: ended.came.map((fact) => ({ ...fact, ...(state.volume!.result === undefined ? { to_run: true } : {}) })) };
}
/** Why the cases do not run in one workbook. What the Hub said of it is in the state, and in the report. */
const notWhole = (why: NotWhole, more: { books?: number; passed?: number } = {}): { came: Came[] } => { const { kind, said: _said, ...facts } = { said: undefined, ...why }; return brought('whole_ended', { why: kind, ...facts, ...more }); };
const listed = (cases: readonly CaseState[]): string => cases.map((c) => c.k).join('、');
/** Whether a workbook of the whole run with several batches has no case left when these leave. Its cases had passed before, and are delivered in their batches then (leaveWhole). Of a batch that runs by itself nothing better would come. */
function emptiesWhole(state: PipelineState, out: readonly CaseState[]): boolean {
  const apart = wholeUnderWay(state)?.apart ?? {}, kept = new Set(state.cases.flatMap((c) => (apart[c.k] !== undefined && c.stage !== 'excluded' && !out.includes(c) ? [apart[c.k]!.part] : [])));
  return Object.values(apart).some(({ part, alone }) => !alone && !kept.has(part));
}
/**
 * Once every case has passed with the plan it has, or is out: all of them run in one workbook, or in as few as can hold them, and what passes there is delivered (functions/whole-run.ts). A batch that no other goes with runs as a whole beside
 * them, unless it has passed so. The first step hands the records of all batches in to one recomposition run, the second opens the run. Neither opens anything at the Hub twice for one and the same whole run: each start has a client key. Where
 * there is to be no such run the state says why, and the batches run as wholes instead (asBatches).
 */
export async function openWhole(state: PipelineState, open: Record<string, unknown>, g: Gates): Promise<Step> {
  checkOpen(state, open); knowParts(state, open);
  // Where the Hub came to no judgement of the records of all cases, a later launch asks it once more before it delivers. What that had ended with stays in the state until there is an answer: a compile that was delivered is delivered again as it is where none comes.
  if (state.whole && !unjudgedTogether(state.whole)) throw new CallFailure('invalid_parameters', '全部用例的整份执行已经开始过', '按 pipeline.ts position 给出的下一步做');
  const ready = state.cases.filter((c) => c.stage === 'ready'), busy = state.cases.filter((c) => c.stage !== 'ready' && c.stage !== 'excluded');
  if (busy.length) throw new CallFailure('invalid_parameters', `还有 ${busy.length} 条没走完流水线（${listed(busy)}）；等它们结束再整份执行`, '等待所有条目走完流水线后再试');
  const back = await lastRun(state), ran: Ran = back === null ? new Map() : await rowsOfRound(back.dir) ?? new Map(), passes = passesOf(ready, ran), { whole } = await settled(state, ready, ran), failing = ready.filter((c) => !passes.has(c));
  if (failing.length) throw new CallFailure('invalid_parameters', `还有 ${failing.length} 条没有执行通过（${listed(failing)}）；全部通过以后再合在一起执行`, '按 pipeline.ts position 给出的下一步做');
  // Nothing has come of the cases that were at work again since the others passed together, or since that was given up: it would begin with the same plans. The workbooks that have passed are delivered as they are.
  const earlier = state.whole_before;
  delete state.whole_before;
  if (earlier?.of === readyPlans(state) && (earlier.run.result !== undefined || ready.every((c) => whole.has(c)))) { keepPasses(passes); state.whole = earlier.run; return asBatches(state, open, g, earlier.run.result === undefined ? brought('whole_stands') : earlier.run.not_passed ? brought('whole_not_again', { times: earlier.run.not_passed, passed: earlier.run.passed }) : notWhole(earlier.run.why!)); }
  const none = (why: NotWhole): Promise<Step> => { keepPasses(passes); state.whole = { n: 0, from: 0, apart: {}, missed: [], written: [], result: 'none', why }; return asBatches(state, open, g, notWhole(why)); };
  const sent = await sentWorkbooks(state), merges = new Map(await Promise.all([...new Set(passes.values())].map(async (dir) => { const index = await readJson(join(dir, 'index.json')).catch(() => null), xlsx = isRecord(index) ? sent.get(String(index.run)) : undefined; return [dir, xlsx === undefined ? undefined : dirname(xlsx)] as const; })));
  const passed: PassedCase[] = ready.map((c) => { const returns = passes.get(c)!, merge = merges.get(returns); return { autoid: c.autoid, batch: bookOf(c), returns, ...(merge === undefined ? {} : { merge }) }; });
  const profile = join(state.plan_dir, 'sources', 'profile.json'), made = await g.run('case-compile', 'whole-workbooks.ts', ['--cases', JSON.stringify(passed), '--profile', profile]);
  if (made.code !== 0) throw stepFailure('算不出全部用例合成几份自动化用例 Excel', made);
  const { workbooks: planned, apart } = JSON.parse(made.stdout.trim().split(/\r?\n/).pop()!) as WholePlan, limit = jobSeconds(await readJson(profile).catch(() => null));
  // Only the measured part can rule out a workbook, even when other batches have no reliable clock.
  const workbooks = planned.map(book => book.estimated ? { ...book, seconds: book.measured ?? null, more: true as const } : book);
  const joined = workbooks.filter((book) => book.batches.length > 1), late = joined.filter((book) => book.seconds !== null && book.seconds > limit).sort((a, b) => b.seconds! - a.seconds!), go = joined.filter((book) => !late.includes(book));
  const why: NotWhole | undefined = late.length ? { kind: 'time', seconds: late[0]!.seconds!, limit, ...(late[0]!.more ? { more: true } : {}), ...(workbooks.length > 1 ? { workbooks: workbooks.length } : {}) } : joined.length ? undefined : apart.time ? { kind: 'time', ...apart.time } : { kind: 'rows' };
  if (!go.length) return none(why!);
  if (ready.some((c) => handInBatch(state, c) > 1)) {
    const said = await recomposeTogether(state, open, ready, g);
    if (said !== null && 'again' in said) return { ...summary(state, []), unjudged: said.again };
    return said === null ? { ...summary(state, []), ...brought('whole_records') } : none({ ...said, said: said.said.slice(0, NOTE_CHARS) });
  }
  const run: NonNullable<PipelineState['whole']> = { n: 0, from: (state.plan_history?.length ?? 0) + 1, apart: {}, used: {}, missed: [], written: [], ...(why ? { why } : {}), ...(workbooks.length > 1 ? { split: apart } : {}) }, kept = join(workRoot(state), WHOLE_PLANS_DIRECTORY);
  let part = lastNumber(state, batchRows(state, open));
  await mkdir(kept, { recursive: true });
  const books = [...go.map(({ batches }) => batches), ...workbooks.filter((book) => !go.includes(book)).flatMap(({ batches }) => batches.map((one) => [one]))].map((batches) => ready.filter((c) => batches.includes(bookOf(c))));
  const before = new Set(ready.filter((c) => c.passed_before !== undefined && (!ran.has(c.autoid) || c.went_back !== undefined)));
  keepPasses(passes);
  for (const c of whole.keys()) c.whole = true;
  for (const own of books.filter((cases) => cases.some((c) => !whole.has(c)) || new Set(cases.map(bookOf)).size > 1)) {
    part++;
    for (const c of own) {
      const plan = join(kept, `${c.plan.index}.json`);
      await replaceFile(plan, await readFile(readyFile(c)));
      if (existsSync(draftFile(c))) { await mkdir(dirname(wholeDraft(plan)), { recursive: true }); await replaceFile(wholeDraft(plan), await readFile(draftFile(c))); } else await rm(wholeDraft(plan), { force: true });
      run.apart[c.k] = { passed_in: passes.get(c)!, ...(before.has(c) ? { before: true } : {}), ...(c.went_back === undefined ? {} : { went_back: c.went_back }), ...(c.part === undefined ? {} : { part_before: c.part }), plan, part, ...(new Set(own.map(bookOf)).size > 1 ? {} : { alone: true }) };
      run.used![c.k] = Object.fromEntries(COUNTED.map((key) => [key, c[key]]));
      // An audit advises: the rounds that went with its advice take nothing from a case that has passed (leaveWhole gives them back).
      if (c.went_back !== undefined) for (const key of COUNTED) delete c[key]; else if (c.audit_advice !== undefined) delete c.audit_rounds;
    }
  }
  for (const c of ready) if (run.apart[c.k] !== undefined) c.part = run.apart[c.k]!.part;
  state.whole = run;
  try { return await openVolume(state, open, ready, [], () => '', g, (message) => ({ ...summary(state, []), message, round: state.volume?.n ?? 0, carried: [], reworked: [], gave_up: [] })); }
  catch (error) {
    // The Hub has refused to put these cases into one run: that would be so at every launch. Any other failure (a booking that is over, a Hub that does not answer) stops the launch, and the next one asks again.
    if (!(error instanceof ExitFailure) || !('turned_down' in error)) throw error;
    await leaveWhole(state, 'none', { kind: 'refused', said: error.fact });
    return asBatches(state, open, g, notWhole(state.whole!.why!, { books: wholeBooks(run), passed: run.passed }));
  }
}
/**
 * The whole run does not go on: the executor ended it at its time limit, its cases did not go into the workbook that they were to go into (`full`), or the Hub did not judge its workbook correct. A plan written for it that the Hub judges wrong is no reason: its case goes back to a writer, as from any merge.
 * `refused` and `unjudged` are the files of tools/open-merge.ts, `said` what the Hub said where there is none. `unsent`: it never sent the workbook, and the user goes on without it.
 */
export async function endWhole(state: PipelineState, open: Record<string, unknown>, end: { cut?: boolean; full?: boolean; unsent?: boolean; said?: string; refused?: string; unjudged?: string }, g: Gates): Promise<Step> {
  const run = wholeUnderWay(state);
  if (!run) throw new CallFailure('invalid_parameters', '现在没有进行中的整份执行', '按 pipeline.ts position 给出的下一步做');
  const refused = end.refused === undefined ? undefined : await refusedCases(state, end.refused);
  if (refused && [...refused].every(([c, { workbook }]) => !workbook && run.written.includes(c.k))) return { ...await reopen(state, open, end.refused, g), ...brought('plans_refused', { cases: some([...refused.keys()]) }) };
  const answer = end.unjudged === undefined ? undefined : await readJson(end.unjudged).catch(() => null), said = (end.said ?? (refused ? [...refused.values()][0]!.words : isRecord(answer) ? String(answer.said ?? '') : '')).slice(0, NOTE_CHARS);
  const back = await lastRun(state), why: NotWhole = end.cut ? { kind: 'cut', limit: jobSeconds(await readJson(join(state.plan_dir, 'sources', 'profile.json')).catch(() => null)) } : end.full ? { kind: 'rows' } : { kind: end.unsent ? 'unsent' : end.unjudged === undefined ? 'refused' : 'unjudged', said };
  const ran: Ran = back === null ? new Map() : await rowsOfRound(back.dir) ?? new Map();
  if (end.cut) {
    run.not_passed = (run.not_passed ?? 0) + 1;
    // What did not pass before the executor ended the run. The case that it was at has output too, and says nothing unless it had failed.
    const reached = [...ran].filter(([, { row }]) => hasOutput(row)), at = reached.at(-1)?.[0], missed = new Set(reached.flatMap(([autoid, { row }]) => (row.verdict === 'fail' || row.verdict !== 'pass' && autoid !== at && !isUnproven(row) ? [autoid] : [])));
    for (const c of state.cases) if (run.apart[c.k] !== undefined && missed.has(c.autoid) && !run.missed.includes(c.k)) run.missed.push(c.k);
  }
  await leaveWhole(state, run.n > 1 || end.cut ? 'failed' : 'none', why, ran);
  return asBatches(state, open, g, notWhole(why, { books: wholeBooks(run), passed: run.passed }));
}

/** The note this round kept of the analysis of a case; undefined where it kept none that was accepted. */
async function noteOfRound(c: CaseState, notesDir: string): Promise<CaseNote | undefined> {
  const note = await noteIn(c, notesDir);
  return note?.round === (c.prior?.length ?? 0) + 1 ? note : undefined;
}
/**
 * The failed cases the device has confirmed what the specification says of (functions/unsupported.ts; the owner's answer of 2026-12-20, item 8): the mark is
 * read from the recomposition record the Hub accepted, kept as it judged it; the analysis is the note this round kept for the case; the device output is the
 * one of the case in the round's returns. A case without an accepted note of this round is not one of them and goes to the rework as any other.
 */
async function confirmedUnsupportedCases(state: PipelineState, failed: readonly CaseState[], ran: Ran, notesDir: string | undefined): Promise<CaseState[]> {
  const stopped: CaseState[] = [];
  if (!notesDir) return stopped;
  for (const c of failed) {
    const name = `${c.recompose.index}.json`;
    const record = await readJson(existsSync(join(acceptedDir(state), name)) ? join(acceptedDir(state), name) : join(state.records_dir, name)).catch(() => null);
    if (!markedUnsupported(record)) continue;
    const found = ran.get(c.autoid)!, note = await noteOfRound(c, notesDir);
    const deviceTexts = await deviceOutputs(found.dir, c.autoid);
    const syntaxRejected = recordedSessionSyntaxRejected(found.row, deviceTexts.length);
    if (confirmedUnsupported({ record, verdict: String(found.row.verdict), ran: !found.row.not_executed, note, deviceTexts, syntaxRejected })) stopped.push(c);
  }
  return stopped;
}

/** Makes a thing when it is first asked for, and once. */
const once = <T>(make: () => Promise<T>): (() => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
/** What comes next for a case whose plan failed with a finding on the device, by what the runs of that plan show (functions/device-defect.ts). `fault`: the answer that the plan itself is at fault. `settled`: it goes to a writer, and its plan does not run again as it is. */
interface Way { next: ReturnType<typeof nextOf>; count: Count; defect: DeviceDefect; fault?: PlanFault; settled?: true }
/**
 * That for each of these cases of which an analysis laid a run of the plan on the device. What the user has written on a case since its last writer was sent comes first. Nor does a plan run again, or end its case, while it lacks a switch that passed
 * plans of its kind set (functions/open-settings.ts): that is asked each time, with the plans that have passed by then. Before a case ends, the answer to the last question on its plan is taken in (functions/plan-fault.ts).
 */
/** What the plan that a case has now sends and checks. The newest run that came to a verdict can be one of a plan before it, whose runs say nothing of this one. */
const workNow = async (c: CaseState): Promise<string | undefined> => workOf(await readJson(readyFile(c)).catch(() => null)) ?? undefined;
async function waysOf(state: PipelineState, cases: readonly CaseState[]): Promise<Map<CaseState, Way>> {
  const ways = new Map<CaseState, Way>(), card = cases.length ? await scopeCard() : '', witnesses = once(() => witnessesOf(state));
  for (const c of cases) {
    const count = await countOf(state, c, await workNow(c));
    if (count === undefined) continue;
    // A finding that names no line which shows the function at work is one like any other: the plan may run again then.
    const way: Way = { next: nextOf(count), count, defect: count.defect };
    // Somebody had closed the case as a defect of the device, and the device did it more than once: that it did not do it in the runs since does not take his word back.
    if (way.next === 'passed' && leftAsDefect(c.again?.closed?.why) && count.defect.failed > 1) way.next = 'as_ever';
    if (way.next === 'as_ever' && count.last !== 'elsewhere' && !(count.last === 'failed' && !count.complete)) way.settled = true;
    if (way.next === 'again' || way.next === 'defect') {
      const open = decidedOn(c, CLOSING.device_defect, card) ? undefined : await openFor(state, c, way.defect.returns, await witnesses());
      if (open === null) way.defect = { ...way.defect, not_compared: true }; else if (open?.length !== 0) { way.next = 'as_ever'; if (open !== undefined) way.settled = true; }
    }
    if (way.next === 'defect') {
      const said = await faultSaid(c, count.work);
      if (said === undefined) way.defect = { ...way.defect, not_read: true }; else if (said.step !== undefined) { way.next = 'as_ever'; way.fault = said; } else if (said.named !== undefined) way.defect = { ...way.defect, named_fault: said.named };
    }
    // Behind a run of all cases it may run again as it is: what another case left behind can have made it fail there.
    if (state.volume) delete way.settled;
    ways.set(c, way);
  }
  return ways;
}
/**
 * The words with which a case leaves behind a run of its plan as it is (`again`), where no writer gets it. Its rounds had been used up (`spent`). Or somebody had closed it as a defect of the device: that stands, unless the analysis of the run or
 * the last question on the plan finds the plan or the test case at fault.
 */
async function leavesWith(c: CaseState, again: CaseState['again'], way: Way | undefined, notesDir: string | undefined): Promise<string | undefined> {
  const why = again?.closed?.why;
  if (again?.spent !== undefined || !leftAsDefect(why) || way?.fault !== undefined) return again?.spent;
  return laidElsewhere(notesDir === undefined ? undefined : await noteOfRound(c, notesDir)) ? undefined : why;
}
/** Those of the cases that go this way. */
const onWay = (ways: ReadonlyMap<CaseState, Way>, next: Way['next']): CaseState[] => [...ways].flatMap(([c, way]) => (way.next === next ? [c] : []));
/** The cases of the round that is back whose plan failed there, or runs again as it is and has run there: what the runs say of the device is asked of them. */
async function toCount(state: PipelineState, ran: Ran): Promise<CaseState[]> {
  const blamed = culprits([...ran.values()].map(({ row }) => row)), here = state.cases.filter((c) => c.stage === 'ready' && (inRun(c) || c.failed_in !== undefined) && ran.has(c.autoid) && (c.again !== undefined || failedRow(ran.get(c.autoid)!.row, blamed)));
  const ruled = await ruledDefects(state, here);
  return here.filter((c) => !ruled.has(c));
}
/**
 * A case that was out before a renewal took its plan in to run again (renew) is out as before where the plan cannot run: a check, an audit or the Hub sent it back, or its record has to be made again. Nobody writes for it, and the report says why.
 */
function closingsStand(state: PipelineState): void {
  for (const c of state.cases) {
    const closed = c.again?.closed;
    if (closed === undefined || c.after_record?.taken || c.stage !== 'accepted' && c.stage !== 'stopped' && c.stage !== 'queued') continue;
    const why = c.stop_kind ?? c.again!.sent_back ?? (c.stage === 'queued' ? 'record_refused' : c.audit_note === undefined ? 'plan_refused' : 'audit_refused');
    standsAsBefore(c, closed, why);
  }
}
/**
 * A plan that ran in an earlier round, as a renewal would have taken it along since: of the record that the Hub has accepted now, which the plan that the case has names, and under the tree that the compile reads now. The checks refuse it
 * otherwise. Where somebody has put that very plan back into the folder of the case, the one that ran last names the record.
 */
async function asTakenAlong(state: PipelineState, c: CaseState, plan: unknown): Promise<unknown> {
  const recordIn = (one: unknown): Record<string, unknown> | undefined => { const data = isRecord(one) ? planDataOf(one) : undefined; return isRecord(data) && isRecord(data.recomposition) ? data.recomposition : undefined; };
  const own = recordIn(plan), had = recordIn(await readJson(readyFile(c)).catch(() => null)), now = had?.record_sha256 === own?.record_sha256 ? recordIn(await ranLast(state, c)) ?? had : had, named = own && now && own.record_sha256 !== now.record_sha256 ? ofRecord(plan, now, true) : plan;
  const run = await readJson(join(state.plan_dir, 'run.json')).catch(() => null), root = isRecord(run) && typeof run.root === 'string' ? run.root : '';
  if ([...JSON.stringify(plan).matchAll(/tree:([0-9a-f]{8,64})\//g)].every((one) => root.startsWith(one[1]!))) return named;
  const trees = await treesRead(state), tree = trees.find((one) => one.root === root);
  return tree ? underTree(named, trees.filter((one) => one !== tree), tree).value : named;
}
/** Whether the draft that is kept is the one that this plan was made of. That of a plan which was written since is not: the next writer of the case would get it as the plan that ran. */
async function draftIsOf(state: PipelineState, c: CaseState, plan: unknown): Promise<boolean> {
  try {
    const [dir] = (await sourcesOf(state, [c], new Set([c]))).keys(), sent = await resolvePlanWithRunDir(expandValue(await readJson(draftFile(c))).value, dir!), work = (one: unknown): string | null => workOf(JSON.parse(collapseJsonText(JSON.stringify(one))));
    return sent.ok && sent.wasIr && work(sent.value) === work(plan);
  } catch { return false; }
}
/** This plan of a case is the one it has, as its finished plan and in the file of its writer. */
async function takePlan(state: PipelineState, c: CaseState, from: string): Promise<void> {
  const ran = await readFile(from), own = await readJson(from), now = await asTakenAlong(state, c, own), plan = now === own ? ran : collapseJsonText(planText(now));
  if (!await draftIsOf(state, c, own)) await rm(draftFile(c), { force: true });
  for (const file of [readyFile(c), writerFile(c)]) { await mkdir(dirname(file), { recursive: true }); await replaceFile(file, plan); }
  c.ready_sha256 = await sha256File(readyFile(c)); await noteAdvice(c);
}
interface Leaving { why: string; words?: string[]; defect?: DeviceDefect; gave_up?: string }
/** What goes with the closing of a case, noted before it leaves. */
const noteClosing = (c: CaseState, { words, defect, gave_up }: Leaving): void => { if (words) c.defect_ruled = words; if (defect) c.device_defect = defect; if (gave_up !== undefined) c.gave_up = gave_up; };

/**
 * Of the cases that failed in a round, those that do not go back to a writer, whatever rounds they have left, each with the closing that says why. The user has ruled the failure of some a defect of the device;
 * `words` are those of the ruling. Some ask for what the manual or a specification says is not supported, and the device has confirmed so. In others the test case says otherwise than the manual or a bound specification, and nobody is asked which
 * of them is right.
 */
async function toRuleOn(state: PipelineState, failed: readonly CaseState[], ran: Ran, notesDir: string | undefined, g: Pick<Gates, 'hub' | 'token'>): Promise<Map<CaseState, Leaving>> {
  const waits = new Map<CaseState, Leaving>(), left = (): CaseState[] => failed.filter((c) => !waits.has(c));
  // What the user has ruled comes before what an analysis found.
  for (const [c, words] of await ruledDefects(state, failed)) waits.set(c, { why: CLOSING.ruled_defect, words });
  const unsupported = await confirmedUnsupportedCases(state, left(), ran, notesDir), quoted = await inConflict(state, left().filter((c) => !unsupported.includes(c)), ran, notesDir, g);
  for (const [c, why] of await notDecided(new Map([...unsupported.map((c) => [c, CLOSING.unsupported] as const), ...quoted]))) waits.set(c, { why });
  return waits;
}

/** Why a case that has used up its rounds goes no further, for the people who read the report. */
const roundsUsedUp = (c: CaseState, verdict: string): string => `${CLOSING.authoring_failure}：测试执行 ${c.device_rounds} 轮仍未通过${c.audit_rounds ? `，另有 ${c.audit_rounds} 轮写好的自动化用例没有通过独立审核，没有测试执行` : ''}${c.unwritten_rounds ? `，另有 ${c.unwritten_rounds} 轮没有写出通过检查的自动化用例，没有测试执行` : ''}（最后一轮判定：${verdict}）`;

/** People are told of the cases that end here as a defect of the device, whatever becomes of the round. */
export async function rework(state: PipelineState, open: Record<string, unknown>, returnsDir: string, notesDir: string | undefined, g: Gates, withoutUnsent = false): Promise<Reworked> {
  const out = new Set(state.cases.filter((c) => c.stage === 'excluded')), facts: Came[] = [], step = await reworkRound(state, open, returnsDir, notesDir, g, facts, withoutUnsent), ended = state.cases.filter((c) => c.excluded === CLOSING.device_defect && !out.has(c));
  const came = [...(ended.length ? brought('device_defects', { cases: some(ended) }).came : []), ...facts, ...(step.came ?? [])];
  return came.length ? { ...step, came } : step;
}
/** `withoutUnsent`: the user goes on without what the Hub does not send (position). Else a round of which a workbook was not sent is not over, and is refused here. */
async function reworkRound(state: PipelineState, open: Record<string, unknown>, returnsDir: string, notesDir: string | undefined, g: Gates, facts: Came[], withoutUnsent: boolean): Promise<Reworked> {
  const inPlay = state.cases.filter((c) => c.stage !== 'excluded'), here = inPlay.filter((c) => inRun(c) || c.failed_in !== undefined);
  const unfinished = inPlay.filter((c) => c.stage !== 'ready');
  if (unfinished.length) throw new CallFailure('invalid_parameters', `还有 ${unfinished.length} 条不是就绪（${unfinished.map((c) => c.k).join('、')}）；重新编写在一轮测试执行回来之后做`, '等待所有条目完成后重试');
  if (state.volume?.result) throw new CallFailure('invalid_parameters', state.volume.result === 'passed' ? `交付用的自动化用例 Excel 已经整份测试执行正确，不再重新编写：共有 ${state.cases.length} 条（其中 ${state.cases.length - inPlay.length} 条不放进这份 Excel）` : `交付用的自动化用例 Excel ${state.volume.n} 次测试执行都没有整份正确，测试执行到此为止（共 ${state.cases.length} 条）`, '直接组装交付目录');
  checkOpen(state, open); knowParts(state, open);
  const unsentBatches: Awaited<ReturnType<typeof roundUnsentBatches>> = withoutUnsent ? await roundUnsentBatches(dirname(returnsDir)) : new Map();
  // Every dispatch of this run was refused, and refused again after a start: its cases leave, and what passed before it, or failed in the round before the rest was opened anew, is gone on with.
  const nothingRan = unsentBatches.size > 0 && inPlay.some((c) => !inRun(c)) && (await latestReturns(dirname(returnsDir))) === null;
  const ran = await withFailedBefore(state, nothingRan ? new Map() : await deviceRows(returnsDir)), elsewhere = new Set(here.filter((c) => c.failed_in !== undefined));
  for (const c of elsewhere) delete c.failed_in;
  // A plan runs again as it is for what its runs say of the device. Where none of them says anything of that, its case is one like any other: a pass ends it, and so does the third run without a conclusion.
  const ranAgain = new Map(here.flatMap((c) => (c.again === undefined ? [] : [[c, c.again] as const])));
  for (const c of ranAgain.keys()) if (await countOf(state, c, await workNow(c)) === undefined) delete c.again;
  const unsentByCase = new Map<string, string>();
  // A round of one workbook need not have its batches in its record.
  if (unsentBatches.size && !Array.isArray(open.batches)) for (const c of here) unsentByCase.set(c.autoid, unsentBatches.values().next().value!.reason);
  if (unsentBatches.size && Array.isArray(open.batches)) {
    for (const batchRow of open.batches.filter(isRecord)) {
      const info = unsentBatches.get(Number(batchRow.batch));
      if (!info || !Array.isArray(batchRow.cases)) continue;
      for (const id of batchRow.cases) unsentByCase.set(String(id), info.reason);
    }
  }
  const rows = new Map([...ran].map(([autoid, found]) => [autoid, found.row]));
  const unsentOut = here.filter((c) => !rows.has(c.autoid) && unsentByCase.has(c.autoid));
  const reachedInPlay = here.filter((c) => !unsentOut.includes(c));
  const unsentWhy = (c: CaseState) => `测试执行没有发到设备（${unsentByCase.get(c.autoid) ?? '环境条件未满足'}）`.slice(0, NOTE_CHARS);
  const blamed = culprits(rows.values());
  const failed: CaseState[] = [], misread = new Map<CaseState, string[]>(), before = state.rounds ?? Math.max(0, ...state.cases.map((c) => c.device_rounds ?? 0));
  for (const c of reachedInPlay) {
    const row = rows.get(c.autoid);
    if (!row) throw new CallFailure('invalid_parameters', `${returnsDir} 的这一轮测试执行里没有条目 ${c.autoid}；写这次合并运行的回传目录`, '检查回传目录与当前编译运行后重试');
    const others = await repliesOfOthers(ran.get(c.autoid)!);
    if (others.length) misread.set(c, others);
    c.device_passed = row.verdict === 'pass';
    if (failedRow(row, blamed)) failed.push(c);
    // A plan that runs again as it is uses up no round, and what says nothing of it is made up for by another run (functions/device-defect.ts).
    if (c.again !== undefined) { if (!unjudged(row)) state.rounds = before + 1; continue; }
    if (!state.volume && neverSent(row)) c.unsent_rounds = (c.unsent_rounds ?? 0) + 1;
    else if (!state.volume && others.length) c.misread_rounds = (c.misread_rounds ?? 0) + 1;
    else if (!state.volume && (!unjudged(row) || blamed.has(c.autoid))) { state.rounds = before + 1; if (row.verdict !== 'pass') c.device_rounds = (c.device_rounds ?? 0) + 1; }
    if (!unjudged(row) || blamed.has(c.autoid)) delete c.unsettled_rounds; else if (state.volume) c.unsettled_rounds = 0; else if (!hadNoTurn(row)) c.unsettled_rounds = (c.unsettled_rounds ?? 0) + 1;
  }
  {
    for (const c of failed) {
      const returnsIndex = ran.get(c.autoid)!.index;
      const pReady = join('cases', c.k, 'ready', `${c.plan.index}.json`), pPlan = join('cases', c.k, 'plan', `${c.plan.index}.json`);
      const rawPlan = await readJson(existsSync(pReady) ? pReady : pPlan).catch(() => null);
      const lowered = rawPlan && isPlanIr(rawPlan) ? await resolvePlanWithRunDir(rawPlan, state.plan_dir).catch(() => null) : null;
      const rejections = extractPriorDeviceRejections({ returnsIndex, caseIds: new Set([c.autoid, c.plan.item, c.recompose.item].filter(Boolean)), priorPlanRaw: lowered && lowered.ok ? lowered.value : rawPlan, round: c.device_rounds ?? 1 });
      for (const r of rejections) {
        const list = (c.prior_rejections ??= []);
        if (!list.some((x) => x.round === r.round && x.source === r.source && x.normalized_command === r.normalized_command)) list.push(r);
      }
    }
  }
  // These leave the compile with their facts kept.
  const waits = await toRuleOn(state, state.volume ? [] : failed, ran, notesDir, g);
  // What the runs show of the device is counted. In a run for delivery such a plan stays in its workbook (`asItIs`), and the next one of that runs it again: no writer gets it, for he may change what the device fails at.
  const ways = await waysOf(state, (await toCount(state, ran)).filter((c) => !waits.has(c))), defects = onWay(ways, 'defect'), onItsOwn = [onWay(ways, 'again'), onWay(ways, 'passed')] as const, [again, passedSince] = state.volume ? [[], []] : onItsOwn, asItIs = state.volume ? onItsOwn.flat() : [];
  for (const c of defects) waits.set(c, { why: CLOSING.device_defect, defect: ways.get(c)!.defect });
  for (const [c, closing] of waits) noteClosing(c, closing);
  // Where they show neither, the case goes back to its writer, with the run that had the finding where the newest one passed or said nothing.
  const lastSaid = new Map<CaseState, string>(), counted = (c: CaseState): boolean => rows.get(c.autoid)!.verdict === 'fail' && ways.get(c)!.count.last !== 'left_out';
  if (!state.volume) for (const c of onWay(ways, 'as_ever')) if (!counted(c)) {
    const found = (await rowsOfRound(ways.get(c)!.count.defect.returns))!.get(c.autoid)!;
    ran.set(c.autoid, found); rows.set(c.autoid, found.row);
    if (!failed.includes(c)) failed.push(c);
    lastSaid.set(c, `Its plan failed in a run on the devices (verdict: ${String(found.row.verdict)}), and nobody has changed it since`);
  }
  const faults = new Map([...ways].flatMap(([c, { fault }]) => (fault ? [[c, fault] as const] : []))), reworkable = failed.filter((c) => !waits.has(c) && !again.includes(c) && !passedSince.includes(c));
  const round = Math.max(1, state.rounds ?? before) + 1;
  const verdictOf = (c: CaseState) => String(rows.get(c.autoid)!.verdict);
  const verdictLabel = (v: string) => (isVerdict(v) ? vocabLabel('verdict', v) : v);
  // Three plans of a case that the runner would not send, or three runs that read other commands, end its rework as three device rounds do.
  const spent = (rounds: number | undefined) => (rounds ?? 0) >= MAX_ROUNDS;
  // So does a third run of one plan without a conclusion (noConclusion).
  const silent = reachedInPlay.filter((c) => !failed.includes(c) && c.again === undefined && spent(c.unsettled_rounds)), leaves = new Map<CaseState, string>();
  for (const c of [...reworkable, ...silent]) { const why = await leavesWith(c, ranAgain.get(c), ways.get(c), notesDir); if (why !== undefined) leaves.set(c, why); }
  const usedUp = [...reworkable.filter((c) => leaves.has(c) || spent(usedRounds(c)) || spent(c.unsent_rounds) || spent(c.misread_rounds)), ...silent];
  // None of them leaves whose subagents were not told what the user has decided on it: it is written again here, with new rounds. In a run of all cases that is asked below, and in the other delivery runs once they are over (takeUp).
  const card = await scopeCard(), decided = state.volume ? [] : usedUp.filter((c) => decidedOn(c, undefined, card)), gaveUp = usedUp.filter((c) => !decided.includes(c));
  for (const c of decided) newRounds(c);
  // The rounds went with what an audit had found in a plan that had passed. Without a pass that is on record the plan runs once more in the next round.
  const restored: CaseState[] = [];
  if (!state.volume) for (const c of [...gaveUp]) if (c.had_passed !== undefined && !leaves.has(c)) {
    const note = notesDir === undefined ? undefined : await noteOfRound(c, notesDir), fault = ways.get(c)?.fault;
    if (fault === undefined && (note?.attribution === 'target_side' || ways.has(c)) || !await backToPassed(c, (fault?.root_cause ?? note?.root_cause)?.trim() || '测试执行没有通过，没有得到失败分析')) continue;
    restored.push(c); gaveUp.splice(gaveUp.indexOf(c), 1); ran.delete(c.autoid);
    if (c.passed_before !== undefined) c.passed_in = c.passed_before;
  }
  for (const c of gaveUp) c.gave_up = leaves.get(c) ?? (spent(usedRounds(c)) ? roundsUsedUp(c, verdictLabel(verdictOf(c))) : spent(c.unsent_rounds) ? `自动化用例里有执行器不执行的命令，${c.unsent_rounds} 次都没有得到这条用例的结果` : spent(c.misread_rounds) ? `测试执行 ${c.misread_rounds} 次，检查读到的是别的主机命令的输出，没有得到这条用例自己的结果` : await noConclusion(c, rows.get(c.autoid)));
  // Somebody had closed it as a defect of the device, and what has run since does not settle it: his closing stands, with what the runs show.
  for (const c of gaveUp) { const shown = leftAsDefect(leaves.get(c)) ? ways.get(c)?.defect ?? ranAgain.get(c)?.closed?.defect : undefined; if (shown) c.device_defect = shown; }
  const done = (message: string): Reworked => ({ ...summary(state, []), message, round, carried: [], reworked: [], gave_up: gaveUp.map((c) => ({ label: `${c.k} ${c.autoid}`, reason: c.gave_up! })) });
  /** What a writer is told of the run its case comes back from: that it says nothing of the plan where that is so, `otherwise` how the plan did. */
  const said = async (c: CaseState, otherwise: string): Promise<string> => {
    const verdict = String(rows.get(c.autoid)!.verdict), unsent = neverSent(rows.get(c.autoid)!) ? await runnerSaid(ran.get(c.autoid)!) : '', others = misread.get(c);
    const why = others ? `${verdict === 'fail' ? 'Every check that failed' : 'A check that passed'} in the last run did not get the reply of its own host command (what it was given belongs to ${others.slice(0, 3).join('; ').slice(0, 300)}). That run is not counted as a device round` : unsent ? `The runner did not carry the last plan out to its end and handed back no output of a device. That run is not counted as a device round. Its reason: ${unsent}` : otherwise;
    return decided.includes(c) ? `${why}. ${DECIDED_ON}` : why;
  };
  const together = wholeUnderWay(state);
  if (together) {
    const notPassed = reachedInPlay.filter((c) => verdictOf(c) !== 'pass'), notProven = notPassed.filter((c) => isUnproven(rows.get(c.autoid)!)), missed = notPassed.filter((c) => hasOutput(rows.get(c.autoid)!) && !notProven.includes(c));
    if (!notPassed.length) { state.volume!.result = 'passed'; return { ...done(summary(state, []).message), ...brought('whole_passed', { cases: here.length }) }; }
    together.not_passed = (together.not_passed ?? 0) + 1;
    for (const c of missed) if (!together.missed.includes(c.k)) together.missed.push(c.k);
    const ruledOff = await ruledDefects(state, failed), notes = new Map(await Promise.all(failed.map(async (c) => [c, notesDir ? await noteOfRound(c, notesDir) : undefined] as const)));
    // The run says nothing against a plan where the analysis puts the cause on something that passes, where its checks were given the replies of other commands, and where nothing of it was sent. It runs again as it is.
    const judged = failed.filter((c) => !ruledOff.has(c) && !defects.includes(c) && !asItIs.includes(c) && notes.get(c)?.attribution !== 'transient' && !misread.has(c) && !neverSent(rows.get(c.autoid)!));
    for (const [c, words] of ruledOff) c.defect_ruled = words;
    for (const c of judged) if (usedRounds(c) < MAX_ROUNDS) c.device_rounds = (c.device_rounds ?? 0) + 1;
    const ruling = await notDecided(judged.length ? await inConflict(state, judged, ran, notesDir, g) : new Map());
    decided.push(...judged.filter((c) => !ruling.has(c) && usedRounds(c) >= MAX_ROUNDS && decidedOn(c, undefined, card)));
    for (const c of decided) newRounds(c);
    const written = judged.filter((c) => !ruling.has(c) && usedRounds(c) < MAX_ROUNDS), out = [...ruledOff.keys(), ...defects, ...judged.filter((c) => !written.includes(c))];
    if (lastWholeRun(together) || emptiesWhole(state, out)) {
      // A defect of the device is one in every workbook: a run in which the case had passed before does not take that back.
      for (const c of defects) exclude(c, CLOSING.device_defect);
      await leaveWhole(state, 'failed', undefined, ran);
      return asBatches(state, open, g, brought('whole_failed', { n: together.not_passed, failed: some(missed), not_reached: notPassed.length - missed.length - notProven.length, ...(notProven.length ? { not_proven: notProven.length } : {}), passed: together.passed }));
    }
    for (const c of written) if (!together.written.includes(c.k)) together.written.push(c.k);
    const ranAs = together.not_passed;
    facts.push(...(asItIs.length ? brought('runs_again', { cases: some(asItIs) }).came : []));
    return openVolume(state, open, inPlay, out, (c) => ruledOff.has(c) ? CLOSING.ruled_defect : defects.includes(c) ? CLOSING.device_defect : ruling.get(c) ?? `${CLOSING.authoring_failure}：第 ${ranAs} 次整份执行没有通过，轮次已经用完（判定：${verdictLabel(verdictOf(c))}）`, g, done, ran, [], undefined, { cases: written, faults, notesDir, misread, said });
  }
  if (state.volume) {
    const notPassed = reachedInPlay.filter((c) => verdictOf(c) !== 'pass');
    const outAll = [...notPassed, ...unsentOut], elsewhere = inPlay.length - here.length;
    if (!outAll.length) {
      state.volume.result = 'passed';
      return done(`交付用的自动化用例 Excel 整份测试执行正确：${here.length} 条在同一次测试执行里逐条正确${elsewhere ? `，${elsewhere} 条沿用此前整份通过的那次` : ''}${state.cases.length - inPlay.length ? `（另有 ${state.cases.length - inPlay.length} 条不放进这份 Excel）` : ''}`);
    }
    if (state.volume.n >= MAX_VOLUMES) {
      const kept = (await settled(state, inPlay.filter((c) => !outAll.includes(c)), ran)).whole.size;
      for (const c of defects) exclude(c, CLOSING.device_defect);
      state.volume.result = 'failed';
      return done(`第 ${state.volume.n} 次交付用的测试执行仍有 ${outAll.length} 条没有通过（${outAll.map((c) => c.k).join('、')}），测试执行到此为止：${kept ? `${kept} 条所在的自动化用例 Excel 已经整份通过，照常交付` : '没有整份检查正确的交付用自动化用例 Excel'}`);
    }
    // Every plan here has passed before, so one that does not pass now runs once more, with its workbook, and leaves when it does not pass then either. One whose failures are laid on the device leaves at the third. In the last volumes one failure is enough.
    const missed = (failed.length ? failed : notPassed).filter((c) => !defects.includes(c)), verified = state.volume.n;
    for (const c of missed) if (!isUnproven(rows.get(c.autoid)!)) c.volume_fails = (c.volume_fails ?? 0) + 1;
    const over = missed.filter((c) => c.volume_fails! >= (asItIs.includes(c) ? DEFECT_FAILURES : 2) || verified >= VOLUMES_CLOSING);
    // Such a plan passed where its case ran without the others of the workbook, and may read what they leave behind. In the first volumes a case that has rounds left is written again, and leaves when that plan fails once.
    const ruledOff = await ruledDefects(state, over.filter((c) => failed.includes(c)));
    for (const [c, words] of ruledOff) c.defect_ruled = words;
    const mayGoOn = verified > VOLUMES_WRITTEN_AGAIN ? [] : over.filter((c) => failed.includes(c) && !ruledOff.has(c) && !asItIs.includes(c) && usedRounds(c) + 1 < MAX_ROUNDS), ruling = await notDecided(mayGoOn.length ? await inConflict(state, mayGoOn, ran, notesDir, g) : new Map());
    const written = mayGoOn.filter((c) => !ruling.has(c)), out = [...defects, ...over.filter((c) => !written.includes(c)), ...unsentOut];
    for (const c of over) if (failed.includes(c) && !misread.has(c) && !neverSent(rows.get(c.autoid)!)) c.device_rounds = (c.device_rounds ?? 0) + 1;
    for (const c of written) c.volume_fails = 1;
    const why = (c: CaseState): string => `${c.volume_fails! > 1 ? `交付用的测试执行里${c.volume_fails === 2 ? '两' : ` ${c.volume_fails} `}次没有通过，最后一次是第 ${verified} 次` : `第 ${verified} 次交付用的测试执行没有通过；从第 ${VOLUMES_CLOSING} 次起不再重试，好让同一份 Excel 的其余用例整份通过`}${failed.length ? '' : '，报告不完整、没有得出结论'}（判定：${verdictLabel(verdictOf(c))}）`;
    return openVolume(state, open, inPlay, out, (c) => unsentOut.includes(c) ? unsentWhy(c) : defects.includes(c) ? CLOSING.device_defect : ruledOff.has(c) ? CLOSING.ruled_defect : ruling.get(c) ?? why(c), g, done, ran, missed.filter((c) => !over.includes(c)), undefined, { cases: written, faults, notesDir, misread, said });
  }
  // These did not run in this round (hasNextRound). They have a round to come, also where every case that ran has passed, unless the user has ruled on them meanwhile.
  await endRuled(state);
  const sentBack = state.cases.filter((c) => c.next_round);
  // A case that used its rounds leaves the rework alone: the rounds the others have left are theirs.
  const rewrite = [...new Set([...reworkable, ...decided])].filter((c) => !gaveUp.includes(c) && !restored.includes(c)), judged = rewrite.filter((c) => failed.includes(c));
  let at = round;
  while (existsSync(join(workRoot(state), `rework-${at}`))) at++;
  const leaving = [...unsentOut, ...waits.keys(), ...gaveUp];
  // A case can have failed in its batch before the rest of that was opened anew, and the rest was not sent: it leaves for its own reason.
  const closedWhy = (c: CaseState) => unsentOut.includes(c) ? unsentWhy(c) : waits.get(c)?.why ?? c.gave_up!;
  // What passed is not run again in this round: it waits for the delivery run, in which every workbook passes as a whole.
  const passedNow = reachedInPlay.filter((c) => !leaving.includes(c) && !again.includes(c) && (verdictOf(c) === 'pass' || passedSince.includes(c))), passedAt = (c: CaseState): string => (passedSince.includes(c) ? ways.get(c)!.count.passed!.returns : ran.get(c.autoid)!.dir), waiting = [...new Set([...inPlay.filter((c) => !inRun(c)), ...passedNow])];
  for (const c of passedNow) delete c.had_passed;
  // The others run again: with a new plan, or with the one they have where their run came to no conclusion. Until 2026-12-24 such a case went along with those that were written again, and where there were none it left
  // the compile after one run that had judged nothing of it.
  const remaining = reachedInPlay.filter((c) => !leaving.includes(c) && !passedNow.includes(c) && c.passed_in === undefined);
  for (const c of passedSince) { delete c.again; c.device_passed = true; }
  if (passedSince.length) facts.push(...brought('passed_since', { cases: some(passedSince) }).came);
  if (!remaining.length && !sentBack.length) {
    if (!leaving.length && here.length === inPlay.length && here.every((c) => verdictOf(c) === 'pass')) return done(`这一轮测试执行 ${inPlay.length} 条全部通过${state.cases.length - inPlay.length ? `（另有 ${state.cases.length - inPlay.length} 条不放进自动化用例 Excel）` : ''}，没有要重新编写的`);
    for (const c of passedSince) c.passed_in = passedAt(c);
    const left = inPlay.filter((c) => !leaving.includes(c));
    if (wholeNext(state, left)) {
      keepPasses(passesOf(left, ran));
      for (const c of leaving) exclude(c, closedWhy(c));
      return { ...done(summary(state, []).message), ...brought('all_passed', { cases: left.length, left_out: some(leaving) }) };
    }
    return openVolume(state, open, inPlay, leaving, closedWhy, g, done, ran);
  }
  const base = join(workRoot(state), `rework-${at}`), priorPlans = join(base, 'prior-plans');
  let noticed: ReadonlyMap<CaseState, string[]> = new Map();
  const nextExcluded = [...state.cases.filter((c) => c.stage === 'excluded' && !c.next_round), ...leaving, ...waiting].map((c) => c.autoid);
  const carryArgs = [...(nextExcluded.length ? ['--exclude', nextExcluded.join(',')] : []), ...(rewrite.length ? ['--rework', rewrite.map((c) => c.autoid).join(',')] : [])];
  const { opened, carriedBy } = await stageCarriedRun(state, open, base, nextExcluded, '新的脚本编写运行', remaining, carryArgs, g, async () => { noticed = await keepRan(state, judged, ran, priorPlans, g); for (const c of again) if (counted(c)) await keepPlan(state, c, ran, priorPlans); }, undefined, elsewhere);
  await switchRun(state, opened.target, opened.planDir, opened.openFile);
  for (const c of leaving) exclude(c, closedWhy(c));
  for (const c of passedNow) c.passed_in = passedAt(c);
  for (const c of again) { c.again ??= {}; if (counted(c)) await intoHistory(c, { ran, plans: priorPlans, notesDir, misread }); }
  await backToWriters(state, judged, { ran, plans: priorPlans, notesDir, noticed, misread, faults, settled: new Set([...ways].flatMap(([c, way]) => (way.settled ? [c] : []))), said: (c) => said(c, lastSaid.get(c) ?? `Its last run on the devices did not pass (verdict: ${String(rows.get(c.autoid)!.verdict)})`) });
  // The last run of these came to no conclusion: their history stands as it is.
  for (const c of rewrite) if (!judged.includes(c)) { c.stage = 'accepted'; c.attempts.write = 0; delete c.ready_sha256; delete c.pending; c.carry = DECIDED_ON; }
  const noRun = withoutRun(sentBack);
  for (const c of sentBack) beginNextRound(c);
  const actions: Action[] = [];
  // One that the checks of the new run send back goes to a writer after all.
  const { carried } = await takeCarried(state, remaining.filter((c) => !rewrite.includes(c)), carriedBy, g, actions);
  await fill(state, g, actions, (c, error) => stop(c, `第 ${round} 轮的编写任务没有生成：${error instanceof Error ? error.message : String(error)}`, 'task_not_made'));
  const step = summary(state, actions), names = (cases: readonly CaseState[]) => cases.map((c) => c.k).join('、');
  if (again.length) facts.push(...brought('runs_again', { cases: some(again) }).came);
  const asBefore = carried.filter((k) => !again.some((c) => c.k === k)).length, left = (why: string): CaseState[] => [...waits].flatMap(([c, one]) => (one.why === why ? [c] : [])), conflicts = left(CLOSING.author_conflict), unsupported = left(CLOSING.unsupported), ruled = left(CLOSING.ruled_defect);
  const message = `${rewrite.length || sentBack.length ? `第 ${round} 轮重新编写` : again.length ? '没有要重新编写的' : '没有要重新编写的，没有得出结论的再执行一次'}：新开脚本编写运行 ${opened.target}（${opened.openFile}）${rewrite.length ? `，${rewrite.length} 条没通过的带着上一轮自动化用例和设备输出重新编写` : ''}${noRun ? `，${noRun}重新编写` : ''}${waiting.length ? `，${waiting.length} 条已经通过的这一轮不再执行，留到最后整份验证` : ''}${asBefore ? `，${asBefore} 条没有得出结论的原样再执行` : ''}${again.length ? `，${again.length} 条的失败分析认为是设备的问题，用同一份自动化用例再执行（${names(again)}）` : ''}${ruled.length ? `，${ruled.length} 条用户已认定是设备的缺陷，不再重新编写（${names(ruled)}）` : ''}${conflicts.length ? `，${conflicts.length} 条用例和手册或规格书不一致，已经放弃（${names(conflicts)}）` : ''}${unsupported.length ? `，${unsupported.length} 条设备不支持，手册或规格书也这样写明，不再重新编写（${names(unsupported)}）` : ''}${gaveUp.length ? `，${gaveUp.length} 条用完 ${MAX_ROUNDS} 轮（${gaveUp.map((c) => c.k).join('、')}），不再重新编写` : ''}。${step.message}`;
  return { ...step, message, round, carried, reworked: [...rewrite, ...sentBack].map((c) => c.k), gave_up: gaveUp.map((c) => ({ label: `${c.k} ${c.autoid}`, reason: c.gave_up! })) };
}

async function refusedCases(state: PipelineState, path: string): Promise<Map<CaseState, Refusal>> {
  let value: unknown;
  try { value = await readJson(path); } catch { throw ofKind({ kind: 'folder_changed', what: 'merge' }, new CallFailure('invalid_parameters', `--refused ${path} 读不出 JSON；写合并工具在它的输出目录里写的 refused.json`, '传入有效的 refused.json 后重试')); }
  if (!isRecord(value) || value.plan_run !== state.plan_run || !Array.isArray(value.cases)) throw ofKind({ kind: 'folder_changed', what: 'merge' }, new CallFailure('invalid_parameters', `--refused ${path} 不是这一轮合并写的（它的脚本编写运行应是 ${state.plan_run}）`, '传入与当前脚本编写运行匹配的 refused.json'));
  const rows = new Map<CaseState, Record<string, unknown>[]>();
  for (const row of value.cases.filter(isRecord)) {
    const c = state.cases.find((x) => x.plan.item === String(row.item));
    if (!c || c.stage !== 'ready') throw new CallFailure('invalid_parameters', `--refused 里的条目 ${String(row.item)}${c ? ` 现在是 ${c.stage}，不是就绪的` : ' 不在这次编译里'}`, '检查 refused.json 中的条目编号后重试');
    rows.set(c, [...(rows.get(c) ?? []), row]);
  }
  if (!rows.size) throw new CallFailure('invalid_parameters', `--refused ${path} 里没有被拒的条目`, '传入包含被拒条目的 refused.json 后重试');
  return new Map([...rows].map(([c, all]) => {
    const own = all.filter((row) => row.requirement !== WORKBOOK_CHECK), text = (field: 'words' | 'english', by: string): string => (own.length ? own : all).map((row) => String(row[field] ?? '')).filter(Boolean).join(by);
    return [c, { words: text('words', '；'), english: text('english', '; '), ...(own.length ? {} : { workbook: true as const }) }];
  }));
}

/** Why a case leaves whose plan ran three times without a conclusion: of 60 real reruns after such a run 52 came to none again, and the two that passed did so at the third. */
async function noConclusion(c: CaseState, row: Record<string, unknown> | undefined): Promise<string> {
  const ran = row?.execution_contexts === undefined ? null : await readJson(readyFile(c)).catch(() => null), last = isRecord(ran) ? lastManaged(parsePriorPlanSnapshot(ran, new Set()), row!.execution_contexts) : null;
  const at = last === null ? '' : last === 'none' ? '（最后一次执行里没有这条用例的命令记录）' : `（最后一次执行记录到第 ${last.step.at} 步“${last.step.line.slice(0, 120)}”，这条命令${!last.sent ? '没有发到设备' : last.ended ? '已经执行完' : '发到了设备，没有执行完的记录'}）`;
  return `同一份自动化用例 ${c.unsettled_rounds} 次测试执行都没有得出结论，${row !== undefined && isUnproven(row) ? 'Hub 没能证实最后一次的结果；请管理员检查后' : `执行器没有交齐判定要的结果${at}；执行器更新后`}再编译这一条`;
}

export async function reopen(state: PipelineState, open: Record<string, unknown>, refusedFile: string | undefined, g: Gates): Promise<Step> {
  if (state.volume?.result) throw new CallFailure('invalid_parameters', `交付用的测试执行已经结束，不再重开`, '直接组装交付目录');
  checkOpen(state, open); knowParts(state, open);
  const busy = state.cases.filter((c) => c.stage !== 'ready' && c.stage !== 'stopped' && c.stage !== 'excluded');
  if (busy.length) throw new CallFailure('invalid_parameters', `还有 ${busy.length} 条没走完流水线（${busy.map((c) => c.k).join('、')}）；等它们结束再新开`, '等待所有条目走完流水线后再试');
  const refused = refusedFile === undefined ? new Map<CaseState, Refusal>() : await refusedCases(state, refusedFile);
  // A case for whose record the Hub gave no answer stands as stopped. The answer that has come since is read before the case is left out.
  if (state.cases.some((c) => c.stage === 'stopped' && c.hand_in !== undefined)) {
    await promoteAccepted(state, g);
    const back = state.cases.filter((c) => c.stage === 'accepted');
    if (back.length) return { ...summary(state, []), message: `Hub 已经收下此前送交的 ${back.length} 条（${back.map((c) => c.k).join('、')}），接着编写` };
  }
  for (const [c, refusal] of refused) refusedByHub(c, refusal);
  await endRuled(state);
  closingsStand(state);
  if (!state.volume) for (const c of state.cases) if (c.had_passed !== undefined && endsRound(c) && !roundLeft(c)) await backToPassed(c, stopWords(c.stop_kind));
  const sentBack = state.cases.filter(hasNextRound), here = state.cases.filter((c) => c.stage === 'ready' && inRun(c));
  // The batches of this round that are back have been on the devices: what passed there is not put at risk again, as after a round that came to its end. In a
  // delivery run that is a workbook that passed as a whole.
  const back = await lastRun(state), ran: Ran = back === null ? new Map() : await rowsOfRound(back.dir) ?? new Map();
  // Of a plan that runs again as it is a pass is not the end: what came of it waits for the end of the round like a failure.
  const counted = here.filter((c) => c.again !== undefined && ran.has(c.autoid));
  const passedNow = state.volume ? (await settled(state, here, ran)).whole : new Map(here.filter((c) => !counted.includes(c)).flatMap((c) => { const found = ran.get(c.autoid), dir = found ? (found.row.verdict === 'pass' ? found.dir : undefined) : c.passed_before; return dir === undefined ? [] : [[c, dir] as const]; }));
  const before = [...passedNow.keys()].filter((c) => c.passed_before !== undefined).length;
  for (const c of passedNow.keys()) delete c.had_passed;
  // Nor is what failed there sent once more with the plan that failed: on 2026-12-24 two cases of 20756 ran again so, and failed again. It waits for the end of the round.
  const blamed = culprits([...ran.values()].map((found) => found.row)), failedNow = state.volume ? [] : here.filter((c) => { const found = ran.get(c.autoid); return counted.includes(c) || found !== undefined && failedRow(found.row, blamed); });
  // What came to no conclusion there runs again with the rest. That was one of the three runs a plan has without one, and after the third the case leaves here as it leaves a rework.
  const toRun = here.filter((c) => !passedNow.has(c) && !failedNow.includes(c)), silent = state.volume ? [] : toRun.filter((c) => ran.has(c.autoid) && !hadNoTurn(ran.get(c.autoid)!.row));
  for (const c of silent) c.unsettled_rounds = (c.unsettled_rounds ?? 0) + 1;
  const spent = silent.filter((c) => c.unsettled_rounds! >= MAX_ROUNDS), members = toRun.filter((c) => !spent.includes(c));
  for (const c of spent) c.gave_up = await noConclusion(c, ran.get(c.autoid)?.row);
  const out = state.cases.filter((c) => c.stage === 'stopped' && !sentBack.includes(c) || spent.includes(c)), ready = state.cases.filter((c) => c.stage === 'ready' && !spent.includes(c));
  const why = (c: CaseState): string => (spent.includes(c) ? c.gave_up! : stopWords(c.stop_kind, c.stopped)), list = (rows: readonly CaseState[]): string => rows.map((c) => c.k).join('、');
  const spentSaid = spent.length ? `${spent.length} 条 ${MAX_ROUNDS} 次测试执行都没有得出结论，不再执行（${list(spent)}）` : '', halted = [...out, ...sentBack].filter((c) => !spent.includes(c));
  // The round that ended without a run is one of the case's, also where none follows it.
  for (const c of out) if (endsRound(c)) countRound(c);
  // Of the run of all cases, as after one that failed (rework): four cases of a joint workbook failed in it, no writer left a new plan for any, and the compile ended with nothing delivered of what had passed.
  if (emptiesWhole(state, out)) {
    await leaveWhole(state, 'failed', undefined, ran);
    return asBatches(state, open, g, brought('nothing_to_run', { cases: some(halted), passed: state.whole?.passed }));
  }
  // Nothing else is left to run in this round, and it ends with what is back. No run is opened, and what passed before a renewal is left out of the round all the same.
  if (!members.length && (failedNow.length || ready.some((c) => c.failed_in !== undefined))) {
    for (const c of [...out, ...sentBack]) exclude(c, why(c));
    for (const c of sentBack) c.next_round = true;
    for (const [c, dir] of passedNow) if (c.passed_before !== undefined) { c.passed_in = dir; c.device_passed = true; }
    return { ...summary(state, []), message: `${halted.length ? `停下的 ${halted.length} 条（${list(halted)}）${sentBack.length ? '不放进这一轮' : '不进这次编译'}；` : ''}${spentSaid ? `${spentSaid}；` : ''}${before ? `继续编译以前测试执行正确、自动化用例没有改的 ${before} 条这一轮不执行，交付时整份验证；` : ''}这一轮其余的都已经执行过，没有通过的接着分析、重新编写` };
  }
  // A case whose round ended without a run is written again in the next one, and the others go to the device without it. Where nothing else is left to run in this round the
  // next one begins at once, and so it does in a delivery run: its workbooks have to pass as a whole, with every case they are to hold.
  const now = !members.length || state.volume ? [...state.cases.filter((c) => c.next_round), ...sentBack] : [], later = now.length ? [] : sentBack;
  // Nothing is left to run in this round, and what has passed still has to pass in one workbook: in that of all cases, or in that of the one batch there is. The new run names the one it replaces, as below.
  if (!members.length && !now.length && wholeNext(state, ready)) {
    keepPasses(passedNow);
    for (const c of out) exclude(c, why(c));
    return { ...summary(state, []), ...brought('all_passed', { cases: ready.length, left_out: some(out) }) };
  }
  if (!members.length && !now.length && ready.length) return openVolume(state, open, [...ready, ...out], out, why, g, (message) => ({ ...summary(state, []), message, round: state.volume?.n ?? 0, carried: [], reworked: [], gave_up: [] }), ran, [], state.plan_run);
  if (!members.length && !now.length) {
    for (const c of out) exclude(c, why(c));
    return { ...summary(state, []), message: `${[halted.length ? `停下的 ${halted.length} 条（${list(halted)}）不进这次编译` : '', spentSaid].filter(Boolean).join('，')}，没有就绪的自动化用例可以合并` };
  }
  let n = 1;
  while (existsSync(join(workRoot(state), `reopen-${n}`))) n++;
  const base = join(workRoot(state), `reopen-${n}`), excluded = [...state.cases.filter((c) => c.stage === 'excluded' && !now.includes(c)), ...out, ...later, ...ready.filter((c) => !members.includes(c))].map((c) => c.autoid);
  const carryArgs = excluded.length ? ['--exclude', excluded.join(',')] : [];
  // Reopening after a write or gate stopped replaces a possibly unsubmitted plan. Name its successor while the
  // booking still stands, so an ended compile does not keep its workflow pack active (M16, 2026-12-20).
  const { opened, carriedBy } = await stageCarriedRun(state, open, base, excluded, '新的脚本编写运行', members, carryArgs, g, undefined, state.plan_run);
  // A failure that was analysed while others were still written waits for the end of the round, which looks for the analyses in its own folder.
  const from = roundDirectory(state.plan_dir);
  for (const c of ready.filter((one) => failedNow.includes(one) || one.failed_in !== undefined)) for (const [dir, name] of [[NOTES_DIRECTORY, `${c.plan.index}.json`], [ANALYSIS_DIRECTORY, `${c.plan.index}.hints.json`]] as const) {
    if (!existsSync(join(from, dir, name))) continue;
    await mkdir(join(base, dir), { recursive: true });
    await copyFile(join(from, dir, name), join(base, dir, name));
  }
  await switchRun(state, opened.target, opened.planDir, opened.openFile);
  for (const [c, dir] of passedNow) { c.passed_in = dir; c.device_passed = true; if (state.volume) c.whole = true; }
  for (const c of failedNow) c.failed_in = ran.get(c.autoid)!.dir;
  for (const c of [...out, ...later]) exclude(c, why(c));
  for (const c of later) c.next_round = true;
  const again = withoutRun(now);
  for (const c of now) beginNextRound(c);
  const actions: Action[] = [];
  const { carried, regated } = await takeCarried(state, members, carriedBy, g, actions);
  await fill(state, g, actions, (c, error) => stop(c, `重新创建运行后的编写任务没有生成：${error instanceof Error ? error.message : String(error)}`, 'task_not_made'));
  const step = summary(state, actions);
  const waits = out.filter((c) => WAITS.has(c.stop_kind)), ruled = out.filter((c) => c.excluded === CLOSING.ruled_defect), ended = out.filter((c) => !waits.includes(c) && !ruled.includes(c) && !spent.includes(c));
  const message = `新开脚本编写运行 ${opened.target}（${opened.openFile}）：${carried.length} 条就绪的自动化用例已原样沿用${regated ? `，${regated} 条重新检查和审核` : ''}${passedNow.size > before ? `；这一轮已经测试执行正确的 ${passedNow.size - before} 条不再执行` : ''}${before ? `；继续编译以前测试执行正确、自动化用例没有改的 ${before} 条这一轮不执行，交付时整份验证` : ''}${failedNow.length ? `；这一轮已经执行过、没有通过的 ${failedNow.length} 条不再执行，这一轮结束后重新编写` : ''}${again ? `；${again}重新编写` : later.length ? `；${withoutRun(later)}不放进这一轮，下一轮重新编写` : ''}${ended.length ? `；停下的 ${ended.length} 条不进这次编译（${list(ended)}）` : ''}${spentSaid ? `；${spentSaid}` : ''}${ruled.length ? `；${ruled.length} 条用户已认定是设备的缺陷，不再重新编写（${list(ruled)}）` : ''}${waits.length ? `；没有得到回答或判断的 ${waits.length} 条先不放进这一轮，其余的结束后接着做（${list(waits)}）` : ''}。${step.message}`;
  return { ...step, message };
}

/**
 * The Hub gave no judgement of the merge of a batch, twice (`file` is what tools/open-merge.ts kept of its answer). That says nothing of the cases, so none of them ends by it: the batch is taken apart
 * and each part is merged by itself, after the batches that are left. Where the Hub judged some of the cases correct, those are one part and the rest is the other; else the batch is halved. No run is
 * opened here and nothing that ran is run again. A case that is alone in its merge waits (WAITS), and the others go on without it.
 *
 * Halving finds the case that breaks a check, and the size a check can still take. It does nothing about a check that is broken for every case: down to each of 24 cases that is 141 hand-ins, and as many
 * again when they are taken up. So as long as no part of a batch has come through, the next one asked is a case alone, another one in each run of the compile, and where a second case alone is not judged
 * either, all that are left of the batch wait.
 */
export async function takeApart(state: PipelineState, openFile: string, file: string): Promise<Step> {
  const open = await readJson(openFile).catch(() => null), value = await readJson(file).catch(() => null);
  if (!isRecord(open) || open.plan_run !== state.plan_run) throw new CallFailure('invalid_parameters', `--open 写这一轮用的 open-compile 文件（它的脚本编写运行应是 ${state.plan_run}）`, '传入当前轮次的创建运行记录');
  if (!isRecord(value) || value.schema !== 'merge-unjudged@1' || value.plan_run !== state.plan_run || !Array.isArray(value.cases)) throw ofKind({ kind: 'folder_changed', what: 'merge' }, new CallFailure('invalid_parameters', `--unjudged ${file} 不是这一轮合并写的（它的脚本编写运行应是 ${state.plan_run}）`, '传入合并工具在它的输出目录里写的 unjudged.json'));
  knowParts(state, open);
  const rows = batchRows(state, open), row = value.batch === undefined ? rows[0] : rows.find((one) => one.batch === value.batch), inBatch = new Set(Array.isArray(row?.cases) ? row.cases : []);
  const members = state.cases.filter((c) => c.stage === 'ready' && inRun(c) && inBatch.has(c.autoid)), said = new Map<string, string[]>();
  if (!members.length) throw new CallFailure('invalid_parameters', `--unjudged ${file} 说的第 ${String(value.batch ?? 1)} 批没有就绪的用例`, '检查这份文件和当前轮次的创建运行记录');
  for (const one of value.cases.filter(isRecord)) said.set(String(one.item), [...new Set([...(said.get(String(one.item)) ?? []), String(one.words ?? '')])].filter(Boolean));
  const answer = (c: CaseState): string => (said.get(c.plan.item)?.join('；') || String(value.said ?? '') || '没有说明原因').slice(0, NOTE_CHARS);
  const parts = rows.filter((one) => cutAs(one) === cutAs(row!)), came = await mergedBatches(roundDirectory(state.plan_dir), state.plan_run), none = !parts.some((one) => came.has(Number(one.batch)));
  if (members.length === 1) {
    const [c] = members as [CaseState], whole = new Set(parts.flatMap((one) => (Array.isArray(one.cases) ? one.cases : []))), alone = state.cases.filter((one) => one.stage === 'excluded' && one.stop_kind === 'hub_unjudged' && whole.has(one.autoid));
    const waits = none && alone.length ? state.cases.filter((one) => one.stage === 'ready' && inRun(one) && whole.has(one.autoid)) : [c];
    for (const one of waits) stop(one, answer(one), 'hub_unjudged');
    await asTheyWere(state);
    // The round goes on without those that still wait. Where they were the last ones, there is no round left: they are dealt with as any case that stopped (reopen).
    if (state.cases.some((other) => other.stage === 'ready' && inRun(other))) for (const one of waits) if (one.stage === 'stopped') exclude(one, stopWords(one.stop_kind, one.stopped));
    return { ...summary(state, []), ...brought('unjudged', { cases: some([c]), beside: some(waits.filter((one) => one !== c)) }) };
  }
  const open_ = members.filter((c) => !said.size || said.has(c.plan.item)), correct = members.filter((c) => !open_.includes(c)), half = Math.ceil(members.length / 2), probe = row!.of !== undefined && none ? members[(state.plan_history?.length ?? 0) % members.length] : undefined;
  const halves = correct.length ? [correct, open_] : probe ? [[probe], members.filter((c) => c !== probe)] : [members.slice(0, half), members.slice(half)];
  let number = lastNumber(state, rows);
  for (const cases of halves) { number++; for (const c of cases) c.part = number; }
  await listParts(state, open, openFile);
  return { ...summary(state, []), ...brought('split', { batch: Number(value.batch ?? 1), parts: halves.map((cases) => ({ batch: cases[0]!.part, cases: cases.length })) }) };
}

/**
 * The cases that wait for a judgement (WAITS) are taken up again, once the others have ended: a run is opened for them alone, and each goes on with what is finished of it. A plan or a record the Hub did
 * not judge, or a record it did not answer for, is handed in again, a plan without an audit to its end is checked and audited again, and a case whose recomposer or writer gave no answer goes to one, with
 * its draft, its rounds and what its writer was told. With them goes a case that was out because the user had ruled its failure a defect of the device, once scope.md does not hold that any more: it is written again, with the
 * rounds it has left. So does one that the user has decided on since it was left out (decidedSince), with new rounds. The others keep the workbooks they passed in.
 */
export async function takeUp(state: PipelineState, open: Record<string, unknown>, g: Gates): Promise<Step> {
  checkOpen(state, open); knowParts(state, open);
  const ruledNow = await endRuled(state);
  const card = await scopeCard(), gone = state.cases.filter((c) => rulingGone(c, card)), withdrawn = gone.filter((c) => usedRounds(c) < MAX_ROUNDS);
  // With no round left it is out for that, as it would be without the ruling. Another decision of the user on it counts from there.
  for (const c of gone) if (!withdrawn.includes(c)) { c.gave_up = roundsUsedUp(c, vocabLabel('verdict', 'fail')); c.excluded = c.gave_up; delete c.defect_ruled; }
  const decided = state.cases.filter((c) => decidedSince(c, card)), anew = [...withdrawn, ...decided];
  const due = state.cases.filter((c) => c.stage === 'excluded' && (WAITS.has(c.stop_kind) || anew.includes(c))), ready = state.cases.filter((c) => c.stage === 'ready');
  const busy = state.cases.filter((c) => c.stage !== 'ready' && c.stage !== 'excluded');
  if (busy.length) throw new CallFailure('invalid_parameters', `还有 ${busy.length} 条没走完流水线（${busy.map((c) => c.k).join('、')}）；等它们结束再接着做`, '等待所有条目走完流水线后再试');
  const back = await lastRun(state), ran: Ran = back === null ? new Map() : await rowsOfRound(back.dir) ?? new Map(), { whole, again } = await settled(state, ready, ran), passes = passesOf(ready, ran);
  // Before the run of all cases it is enough that each of the others has passed: that run is to have these as well.
  const left = wholeNext(state, ready) ? ready.filter((c) => !passes.has(c)) : again;
  if (!due.length || left.length) return { ...summary(state, []), kept: true, ...(due.length ? brought('still_waiting', { cases: due.length, others: left.length }) : ruledNow.length ? brought('ruled', { cases: some(ruledNow) }) : brought('none_waiting')) };
  let n = 1;
  while (existsSync(join(workRoot(state), `reopen-${n}`))) n++;
  const base = join(workRoot(state), `reopen-${n}`), others = state.cases.filter((c) => !due.includes(c)).map((c) => c.autoid), plans = due.filter((c) => c.stop_kind === 'hub_unjudged'), handedIn: CaseState[] = [], records: CaseState[] = [], spare = new Map<CaseState, Uint8Array>();
  // The auditors of these gave no answer, or none that can be used. What a writer handed in is judged under the new run as it was handed in. A plan that a renewal took along, or of which no draft is kept, is carried there like a
  // finished one before it is judged.
  for (const c of due) if (auditOpen(c.stop_kind)) {
    if (!c.taken_along) await giveBackDraft(state, c);
    const left = await readJson(writerFile(c)).catch(() => null), kept = join('cases', c.k, 'ready', `${c.plan.index}.json`);
    if (left !== null) handedIn.push(c);
    // Beside a new plan that is audited now goes the finished one whose place it was to take.
    if (left !== null && c.finished !== undefined && existsSync(kept)) spare.set(c, await readFile(kept));
    if (left !== null && !isPlanIr(left)) { await makeWhole(c); await mkdir(dirname(kept), { recursive: true }); await replaceFile(kept, await readFile(writerFile(c))); plans.push(c); }
  }
  // Whole again: the Hub is given the batch as it cut it, with the cases that are left of it. Beside the others of that batch, which have a workbook they passed in, they are a part: taken for one
  // batch, the two would never pass as a whole, and the cases that go on waiting would not be taken up again.
  for (const c of due) delete c.part;
  let number = lastNumber(state, batchRows(state, open));
  for (const [batch, cases] of Map.groupBy(due, (c) => c.batch)) if (ready.some((c) => (c.part ?? c.batch) === batch)) { number++; for (const c of cases) c.part = number; }
  const failedIn: Ran = new Map(), notesOf = new Map<CaseState, string | undefined>(), kept = join(base, 'prior-plans');
  for (const c of anew) { const last = await lastFailedRun(state, c), row = last === null || !last.newest || inHistory(c, last) ? undefined : (await rowsOfRound(last.dir))?.get(c.autoid); if (row) { failedIn.set(c.autoid, row); notesOf.set(c, last!.notes); } }
  const rewritten = anew.filter((c) => failedIn.has(c.autoid));
  let noticed: ReadonlyMap<CaseState, string[]> = new Map();
  // What has run as a whole stays delivered so until these have passed, and then all of them run as a whole.
  // A run of all cases that has passed is one of these, and so is one that the user went on without because the Hub did not send it. Until 3.52.0 both were forgotten here: the first could run once more, and the second was refused again.
  if (state.whole !== undefined && (state.whole.result === undefined || state.whole.not_passed || state.whole.why?.kind === 'unsent')) state.whole_before = { run: state.whole, of: readyPlans(state) };
  delete state.whole;
  const { opened, carriedBy } = await stageCarriedRun(state, open, base, others, '新的脚本编写运行', plans, others.length ? ['--exclude', others.join(',')] : [], g, rewritten.length ? async () => { noticed = await keepRan(state, rewritten, failedIn, kept, g); } : undefined, undefined, new Set(plans));
  const spared = await carrySpare(state, base, opened.planDir, spare, others, g);
  await switchRun(state, opened.target, opened.planDir, opened.openFile);
  // One that has not been judged in this run (`anew`) comes back from the carry without a judgment, and stays as it is: where it is fallen back on it goes through the checks and its audit.
  for (const c of due) { const { finished } = c, file = spared.get(c), plan = file !== undefined ? await readFile(file) : finished?.anew ? spare.get(c) : undefined; delete c.finished; if (finished && plan !== undefined) { await replaceFile(readyFile(c), plan); c.finished = { ...finished, waited: true }; } }
  keepPasses(passes);
  for (const c of whole.keys()) c.whole = true;
  delete state.volume;
  for (const c of due) {
    const kind = c.stop_kind, record = kind === 'record_unjudged' || kind === 'record_unanswered' ? await readSubmittedFileBytes(deferredFile(state, c), 'file').catch(() => null) : null;
    delete c.excluded; delete c.stopped; delete c.stop_kind; delete c.hand_in; delete c.next_round; delete c.lacks;
    if (anew.includes(c)) {
      // It never had a record that the Hub took: that is where it begins again.
      const recorded = c.record_accepted || c.attempts.write > 0;
      delete c.defect_ruled; delete c.device_defect; c.stage = 'accepted'; c.attempts.write = 0;
      if (decided.includes(c)) newRounds(c);
      if (rewritten.includes(c)) await backToWriters(state, [c], { ran: failedIn, plans: kept, notesDir: notesOf.get(c), noticed, said: () => (decided.includes(c) ? DECIDED_ON : RULING_GONE) });
      // Its last round ended without a run, or its last run without a conclusion: its history stands as it is, and what sent its plan back is still to be told.
      else c.carry = [decided.includes(c) ? DECIDED_ON : RULING_GONE, c.carry].filter(Boolean).join('. ');
      if (!recorded) { c.stage = 'queued'; c.attempts.recompose = 0; continue; }
      // Its record did not go along when the manuals or the recomposition pack were published again.
      if (c.record_accepted === false) { c.after_record = c.carry === undefined ? {} : { carry: c.carry }; recomposeAgain(c, 'It was not handed in to the run the compile is at'); }
      continue;
    }
    if (UNSETTLED.has(kind)) c.taken_up = true; else delete c.carry;
    if (c.had_passed !== undefined) c.had_passed.waited = true;
    if (plans.includes(c)) c.stage = 'ready';
    else if (kind === 'write_unanswered') c.stage = 'accepted';
    else if (auditOpen(kind)) { c.stage = 'accepted'; if (!handedIn.includes(c)) c.attempts.write = 0; }
    else if (record !== null) { c.stage = 'recomposing'; c.deferred_record = { sha256: digestOf(record) }; records.push(c); }
    else c.stage = 'queued';
  }
  const actions: Action[] = [];
  await takeCarried(state, plans, carriedBy, g, actions, undefined, handedIn);
  // The check of such a record may have failed itself, so it is checked again, as one whose hand-in was cut off is (handInAgain).
  for (const c of records) { delete c.deferred_record; await recomposeEnded(state, c, g, true, true); }
  recomposeRefused(state);
  await fill(state, g, actions, (c, error) => stop(c, `重新创建运行后的编写任务没有生成：${error instanceof Error ? error.message : String(error)}`, 'task_not_made'));
  const waited = due.filter((c) => !anew.includes(c));
  return { ...summary(state, actions), ...brought('taken_up', { waited: some(waited), withdrawn: some(withdrawn), decided: some(decided) }) };
}

/** The finished plans of cases whose new ones wait for an audit, as the run that takes these cases up reads them: the files by case. One that does not go along, or whose own audit does not hold there, is none to fall back on. */
async function carrySpare(state: PipelineState, base: string, planDir: string, spare: ReadonlyMap<CaseState, Uint8Array>, others: readonly string[], g: Gates): Promise<Map<CaseState, string>> {
  const files = new Map<CaseState, string>(), cases = [...spare.keys()];
  for (const [n, [source, own]] of [...await sourcesOf(state, cases, new Set(cases))].entries()) {
    const plans = join(base, `spare-plans-${n + 1}`), advised: string[] = [];
    await mkdir(plans, { recursive: true });
    for (const c of own) {
      const file = join(plans, `${c.plan.index}.json`);
      await writeFile(file, spare.get(c)!);
      // What an audit found in this plan is in it alone: the case has said nothing of it since its new plan came.
      const plan = await readJson(file).catch(() => null);
      if (adviceIn(isRecord(plan) ? planDataOf(plan) : undefined) !== undefined) advised.push(c.autoid);
    }
    const rows = await carryPlans(state, base, planDir, others.length ? ['--exclude', others.join(',')] : [], g, { source, plans, into: join(base, `spare-${n + 1}`), advised }).catch(() => new Map() as Carried);
    for (const c of own) { const row = rows.get(c.autoid); if (row?.file && row.fidelity !== 'stripped') files.set(c, row.file); }
  }
  return files;
}

/** What the next subagent of a case is told that goes on, or comes back, because the user has decided on it. */
const DECIDED_ON = 'The user has decided on this case since it was last worked on, and it begins its rounds anew. The decision is in the task file';
/** What the next writer of a case is told whose ruling is gone from scope.md. */
const RULING_GONE = 'The user had ruled that the failure of this case is a defect of the device, and has withdrawn that. The case is written again: see the task file for its last plan, device returns and failure analysis';
/**
 * The device run in which a case failed for the last time: its returns, the plan run its plan was judged in, and the notes of its analysis. `newest`: it has not run since. Null when no round kept one. A run that was set aside with a whole run (whole_aside) is none of its cases.
 * A case comes back from such a run where it is its newest and not in its history yet (inHistory). Until 2026-12-24 one that had ended without a run after it was given the same run a second time, as a round of the plan in its file.
 */
interface FailedRun { dir: string; planRun: string; row: Record<string, unknown>; newest: boolean; notes?: string; attribution?: string }
const inHistory = (c: CaseState, run: FailedRun): boolean => c.prior?.some((one) => join(one.returns) === join(run.dir)) === true;
async function lastFailedRun(state: PipelineState, c: CaseState): Promise<FailedRun | null> {
  const runs = [...(state.plan_history ?? []), { run: state.plan_run, dir: state.plan_dir }].reverse();
  // A case that failed before the rest of its round was opened anew (failed_in) may have been analysed after that: then its analysis stands in the folder of the new round, in which it did not run.
  let later: { notes: string; note: Record<string, unknown> } | undefined, newest = true;
  for (const { run, dir } of runs) {
    const round = roundDirectory(dir), returns = await latestReturns(round), found = returns === null ? undefined : (await rowsOfRound(returns.dir))?.get(c.autoid), notes = join(round, NOTES_DIRECTORY);
    const kept = await readJson(join(notes, `${c.plan.index}.json`)).catch(() => null), note = isRecord(kept) && isRecord(kept.cases) ? kept.cases[c.autoid] : undefined, own = isRecord(note) ? { notes, note } : undefined;
    if (state.whole_aside?.includes(String(found?.index.run))) continue;
    if (!found) { later = own ?? later; continue; }
    if (found.row.verdict === 'pass' || (unjudged(found.row) && !neverSent(found.row))) { later = undefined; newest = false; continue; }
    const mergeRun = typeof found.index.run === 'string' ? found.index.run : null, said = own ?? later;
    return { dir: found.dir, row: found.row, newest, planRun: (mergeRun === null ? null : await judgedPlanRun(dirname(found.dir), run, mergeRun)) ?? run, ...(said ? { notes: said.notes, ...(isAttribution(said.note.attribution) ? { attribution: said.note.attribution } : {}) } : {}) };
  }
  return null;
}

/** Whether two files hold the same plan, whatever run and audit they carry. `as`: the form that both are compared in, where one of them has its long names as the length placeholders they were made from (keepPlan). */
async function sameWork(one: string, other: string, as: (text: string) => string = (text) => text): Promise<boolean> {
  const [a, b] = (await Promise.all([one, other].map((path) => readJson(path).catch(() => null)))).map((plan) => {
    const data = isRecord(plan) ? planDataOf(plan) : undefined;
    return isRecord(data) ? as(JSON.stringify({ ...data, fidelity: undefined })) : null;
  });
  return a !== null && a === b;
}

/** Whether two files hold plans that send and check the same (workOf), whichever of them has its long names as the length placeholders. False where one of them is no plan. */
async function doTheSame(one: string, other: string): Promise<boolean> {
  const [a, b] = await Promise.all([one, other].map((path) => readFile(path, 'utf8').then((text) => workOf(JSON.parse(collapseJsonText(text)))).catch(() => null)));
  return a !== null && a === b;
}

/** The trees this compile has read: the one its records were made from and those of its plan runs, each once. */
async function treesRead(state: PipelineState): Promise<TreeTexts[]> {
  const trees = new Map<string, TreeTexts>();
  // A renewal that was cut off has written plans under a tree that only its own folder names.
  const cut = (await readdir(workRoot(state)).catch(() => [] as string[])).filter((name) => /^renew-[1-9][0-9]*$/.test(name)).map((name) => join(workRoot(state), name, 'recompose-run'));
  for (const dir of new Set([state.recompose_dir, state.plan_dir, ...[...(state.recompose_history ?? []), ...(state.plan_history ?? [])].map((row) => row.dir), ...cut])) {
    const run = await readJson(join(dir, 'run.json')).catch(() => null);
    if (isRecord(run) && typeof run.root === 'string' && trees.has(run.root)) continue;
    const tree = await readTreeTexts(dir);
    if (tree) trees.set(tree.root, tree);
  }
  return [...trees.values()];
}
/** The slots of the documents of the devices that a run opened now is bound to in another revision than the round. */
async function otherDocuments(open: Record<string, unknown>, openFile: string): Promise<string[]> {
  const now = await readJson(openFile).catch(() => null);
  return isRecord(now) ? [...DOCUMENT_SLOTS, 'inventory'].filter((slot) => now[slot] !== open[slot]) : [];
}
/** Whether each run of `now` read the tree the one of `before` read, under the same version of its pack. */
async function sameInputs(before: readonly string[], now: readonly string[]): Promise<boolean> {
  const read = async (dir: string): Promise<string | null> => { const run = await readJson(join(dir, 'run.json')).catch(() => null); return isRecord(run) && typeof run.root === 'string' && typeof run.pack === 'string' ? `${run.root} ${run.pack}` : null; };
  const [old, fresh] = await Promise.all([Promise.all(before.map(read)), Promise.all(now.map(read))]);
  return old.every((one, n) => one !== null && one === fresh[n]);
}
/** The text of the manuals that the last analysis of a case found its test case in conflict with. */
async function conflictOf(state: PipelineState, c: CaseState): Promise<string | undefined> {
  const last = await lastFailedRun(state, c), kept = last?.notes === undefined ? null : await readJson(join(last.notes, `${c.plan.index}.json`)).catch(() => null);
  const note = isRecord(kept) && isRecord(kept.cases) ? kept.cases[c.autoid] : undefined, conflict = isRecord(note) ? note.author_conflict : undefined;
  return isRecord(conflict) && typeof conflict.reference === 'string' ? conflict.reference : undefined;
}
/** Which calls of a run are the shell of a test host, by the profile it was opened with. */
async function shellsOf(planDir: string): Promise<IsShell> {
  const run = await readJson(join(planDir, 'run.json')).catch(() => null), cfg = isRecord(run) ? frozenConfig(run, await loadRunObjects(planDir, run)) : null;
  return cfg?.valid ? hostShells(cfg.profile) : () => false;
}
/**
 * The plans of the cases as the pack writes them now: under the tree that is read now (`now`; null where it is the same), and the file a writer works on with the
 * terminals of its test hosts widened. A finished plan stays the one that ran, and what the files were stays in `kept`. Returns the references of a case's plan
 * whose manual text is not the same any more.
 */
async function plansAsNow(state: PipelineState, kept: string, before: readonly TreeTexts[], now: TreeTexts | null, isShell: IsShell): Promise<Map<CaseState, string[]>> {
  const stale = new Map<CaseState, string[]>();
  for (const c of state.cases) for (const part of ['plan', 'ready', 'source']) {
    const file = join('cases', c.k, part, `${c.plan.index}.json`), found = await readFile(file).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; return null; });
    let own: unknown;
    try { own = found === null ? null : JSON.parse(found.toString('utf8')); } catch { continue; } // a file its writer left unfinished
    // A writer that was stopped at its work left the plan with its texts beside it.
    const { plan, files } = await gather(own, dirname(file));
    const { value: read, changed } = now ? underTree(plan, before, now) : { value: plan, changed: [] }, value = part === 'plan' ? withHostWidth(read, isShell) : read;
    if (changed.length) stale.set(c, [...new Set([...(stale.get(c) ?? []), ...changed])]);
    if (found === null || JSON.stringify(value) === JSON.stringify(plan)) continue;
    const bytes = wholeBytes(found, own, plan), written = collapseJsonText(planText(value)), was = join(kept, c.k, part);
    await mkdir(was, { recursive: true });
    await writeFile(join(was, basename(file)), bytes, { mode: 0o600 });
    await putPlan(file, written, files);
    if (part === 'plan') sameInWords(c, bytes, written);
  }
  return stale;
}
const textsChanged = (references: readonly string[]): string => `The manual text behind these references is not the same any more: ${references.join(', ')}`;
/** The compile goes on at another recomposition run: its items, the batches of its open record and a folder of its own for the records. Returns the accepted records it had, and the drafts of those a recomposer was told to change. */
async function switchRecomposition(state: PipelineState, next: { run: string; dir: string }, base: string): Promise<{ accepted: Map<CaseState, string>; drafts: Map<CaseState, string> }> {
  const accepted = new Map<CaseState, string>(), drafts = new Map<CaseState, string>();
  for (const c of state.cases) {
    const file = c.stage === 'excluded' && !(staysOutWith(c.excluded) && c.record_accepted) ? undefined : (c.record_accepted ? [acceptedDir(state), state.records_dir] : c.after_record ? [state.records_dir] : []).map((dir) => join(dir, `${c.recompose.index}.json`)).find((path) => existsSync(path));
    if (file !== undefined) (c.record_accepted ? accepted : drafts).set(c, file);
  }
  (state.recompose_history ??= []).push({ run: state.recompose_run, dir: state.recompose_dir, records: state.records_dir });
  delete state.recomposed_together;
  state.recompose_run = next.run; state.recompose_dir = next.dir; state.records_dir = join(base, 'records');
  const at = new Map((await itemFiles(next.dir)).map((row) => [String(row.value.id), row.index])), open = (await readJson(openFileOf(state))) as Record<string, unknown>;
  const numbers = new Set((Array.isArray(open.batches) ? open.batches.filter(isRecord) : []).map((row) => row.batch));
  for (const c of state.cases) {
    c.recompose.index = at.get(c.recompose.item) ?? c.recompose.index;
    const batch = batchOfCase(open, c.autoid);
    // The new plan run does not have a case that stays out; the batches keep their numbers, and its record belongs to the one it was in.
    if (batch !== null) c.batch = batch; else if (c.stage !== 'excluded' || !numbers.has(c.batch)) delete c.batch;
    delete c.hand_in; delete c.deferred_record; c.record_accepted = false;
    if (c.stage !== 'excluded' && !accepted.has(c)) { c.stage = 'queued'; c.attempts.recompose = 0; }
  }
  return { accepted, drafts };
}
/**
 * A record that cannot be taken along as it is goes to a recomposer, who finds it in place. The finished plan that was written from it waits: its own texts stand, so it is judged by the
 * checks and an audit once the new record is there, and only what they say sends it to a writer. In a rehearsal on 2026-12-24 five of 19 plans that had passed would have been written again
 * for a row their record had twice.
 */
function recomposeAgain(c: CaseState, why: string): void {
  const { plan, finished, passed, carry, waits } = c.after_record ?? {};
  delete c.stopped; delete c.stop_kind; delete c.deferred_record; delete c.hand_in; delete c.pending;
  // A case that stays out is given to nobody. Its record is made again when it comes back.
  if (waits !== undefined) { delete c.after_record; delete c.carry; c.record_accepted = false; exclude(c, waits); return; }
  c.stage = 'queued'; c.attempts.recompose = 0; c.record_accepted = false;
  c.carry = `The record of this case was accepted before the manuals or the recomposition pack were published again. It is in place as it was: change what is named, and whatever in the record no longer holds with that, and keep the rest. ${why}`.slice(0, NOTE_CHARS);
  c.after_record = { ...(plan ? { plan } : {}), ...(finished ? { finished } : {}), ...(passed ? { passed } : {}), ...(carry ? { carry } : {}) };
}
/**
 * Records whose hand-in was under way when its command ended, and those taken along whose hand-in got no answer or no judgement. Where the answer is there it counts. Else the same record goes in again, and the Hub, which takes the hand-ins of a run one after the other,
 * answers it as it did the first. Each is checked before that: its check may have failed itself the last time, and one record that the pack refuses keeps the Hub from being asked for all that go in with it.
 */
async function handInAgain(state: PipelineState, g: Gates): Promise<void> {
  const left = () => state.cases.filter((c) => handInCut(c) || takenAlong(c) && c.deferred_record?.again === true);
  if (left().length) await promoteAccepted(state, g);
  for (const c of left()) {
    if (c.after_record?.taken && handInCut(c)) c.after_record.unanswered = c.stopped ?? NOT_CONFIRMED;
    c.stage = 'recomposing';
    delete c.stopped; delete c.stop_kind; delete c.carry; delete c.hand_in;
    await recomposeEnded(state, c, g, true, true);
    if (c.deferred_record) c.deferred_record.again = true;
  }
  recomposeRefused(state);
}
/** What goes along of the plans of a case while its record is handed in again. */
type PlanAlong = Pick<NonNullable<CaseState['after_record']>, 'plan' | 'finished'>;
/** Records taken along that the check of the pack or the Hub refused. One whose hand-in has no answer yet is no refused one. */
function recomposeRefused(state: PipelineState): void {
  for (const c of state.cases) if (c.stage === 'stopped' && c.after_record?.taken && c.hand_in === undefined && !WAITS.has(c.stop_kind)) recomposeAgain(c, c.carry ?? 'The record was not accepted as it is');
}
/**
 * Hands the accepted records in again, to the recomposition run the compile is at now: each is written under the tree that is read now, checked by the pack as it is
 * now and judged by the Hub like one a recomposer has just written. A record that quotes a text of the manuals that is no longer there as it was is made again.
 */
async function takeRecordsAlong(state: PipelineState, { accepted: records, drafts }: { accepted: ReadonlyMap<CaseState, string>; drafts: ReadonlyMap<CaseState, string> }, plans: ReadonlyMap<CaseState, PlanAlong>, stale: ReadonlyMap<CaseState, string[]>, passed: ReadonlySet<CaseState>, before: readonly TreeTexts[], now: TreeTexts, g: Gates, actions: Action[]): Promise<void> {
  await mkdir(state.records_dir, { recursive: true });
  // A draft its recomposer left half written is not one to go on from.
  for (const [c, file] of drafts) { const draft = await readJson(file).catch(() => null); if (draft !== null) await writeFile(join(state.records_dir, `${c.recompose.index}.json`), JSON.stringify(underTree(draft, before, now).value, null, 2) + '\n'); }
  for (const [c, file] of records) {
    const { value, changed } = underTree(await readJson(file), before, now), gone = stale.get(c), plan = gone ? undefined : plans.get(c);
    const carry = [...(c.carry === undefined ? [] : [c.carry]), ...(gone ? [`${textsChanged(gone)}. Your plan rests on them: change what is named and keep the rest`] : [])].join('. ');
    await writeFile(join(state.records_dir, `${c.recompose.index}.json`), JSON.stringify(value, null, 2) + '\n');
    c.after_record = c.stage === 'excluded' ? { taken: true, waits: c.excluded! } : { taken: true, ...plan, ...(passed.has(c) ? { passed: true } : {}), ...(carry ? { carry } : {}) };
    delete c.carry; delete c.ready_sha256; delete c.action; delete c.excluded;
    if (changed.length) { recomposeAgain(c, textsChanged(changed)); continue; }
    c.stage = 'recomposing';
    await recomposeEnded(state, c, g, true, true);
  }
  // A finished plan that waits for a record still to be made goes along like the others, unless a text of its own changed this time.
  for (const [c, gone] of stale) if (c.after_record?.plan && !c.after_record.taken) c.after_record = { carry: `${textsChanged(gone)}. Your plan rests on them: change what is named and keep the rest` };
  recomposeRefused(state);
  // The checks of the records may have taken the time of this command. The next one begins with the hand-in.
  if (!timeUp(g)) await flushRecomposed(state, g, actions);
  recomposeRefused(state);
  waitOutside(state);
  await g.save?.();
}
/** The cases that wait for a ruling, once the Hub has their records: they stay out as before. */
function waitOutside(state: PipelineState): void {
  for (const c of state.cases) if (c.stage === 'accepted' && c.after_record?.waits !== undefined) { const { waits } = c.after_record; delete c.after_record; exclude(c, waits); }
}
/** The cases whose record was taken along and is accepted: a finished plan is checked and audited as it is, any other case goes to its writer with the note it had. */
async function goOnFromRecord(state: PipelineState, g: Pick<Gates, 'run'> & Partial<Gates>, actions: Action[], leave: (c: CaseState) => boolean = none): Promise<void> {
  waitOutside(state);
  const cases = state.cases.filter((c) => c.stage === 'accepted' && c.after_record !== undefined && !leave(c)), planned = cases.filter((c) => c.after_record!.plan !== undefined);
  // The accepted records are read once for the cases of a batch, not once for each case.
  for (const from of new Set(planned.filter((c) => !existsSync(join(state.plan_dir, 'briefs', `${runIndex(c)}.md`))).map((c) => batchRunsOf(state, c)?.late_run))) {
    const read = await g.run('case-compile', 'refresh-late.ts', ['--hub', g.hub!, '--run', state.plan_run, '--dir', state.plan_dir, ...(from ? ['--from', from] : [])], `${g.token}\n`);
    if (read.code !== 0) throw stepFailure('重组记录已被 Hub 受理，但脚本编写运行刷新不到', read);
  }
  const late = planned.length ? readLateFile(state.plan_dir, state.plan_run) : null, isShell = planned.length ? await shellsOf(state.plan_dir) : () => false;
  for (const [n, c] of cases.entries()) {
    if (n > 0 && timeUp(g)) break; // one at least, so that every command brings the compile further
    const { plan, finished, passed, carry } = c.after_record!;
    if (plan === 'ready') {
      const kept = await readJson(join('cases', c.k, 'ready', `${c.plan.index}.json`)), proof = overlayOf(late, c.plan.item)?.recomposition;
      await replaceFile(writerFile(c), collapseJsonText(planText(ofRecord(withHostWidth(kept, isShell), proof, true))));
    }
    delete c.after_record;
    if (carry) c.carry = carry;
    if (finished) c.finished = finished;
    if (plan !== undefined) await takeCarried(state, plan === 'ready' ? [c] : [], new Map(), g as Gates, actions, passed ? new Set([c]) : new Set(), plan === 'handed_in' ? [c] : []);
  }
}
/** A finished plan as one of the record the Hub has accepted now. Its audit was of the plan as the runs before read it: `judged` keeps it, to be compared (stillReleased). */
function ofRecord(plan: unknown, proof: unknown, judged = false): unknown {
  if (!isRecord(plan) || !isRecord(plan.slots) || !Array.isArray(plan.slots.plan) || !isRecord(plan.slots.plan[0]) || !isRecord(plan.slots.plan[0].data)) return plan;
  const { fidelity, ...rest } = plan.slots.plan[0].data, data = judged && fidelity !== undefined ? { ...rest, fidelity } : rest;
  const recomposition = isRecord(data.recomposition) && isRecord(proof) ? { ...data.recomposition, receipt: proof.receipt, record_sha256: proof.record_sha256 } : data.recomposition;
  return { ...plan, slots: { ...plan.slots, plan: [{ ...plan.slots.plan[0], data: { ...data, ...(recomposition === undefined ? {} : { recomposition }) } }, ...plan.slots.plan.slice(1)] } };
}

/** The closings that say of the test case and the device what a new pack does not change: a case with one runs again when the user decides so. */
const settledAs = (closing: string | undefined): boolean => leftForConflict(closing) || leftAsUnsupported(closing) || leftAsDefect(closing);
/** Those with which a case can stay out through a renewal: its accepted record goes along to the runs that are opened then, for the day it comes back. */
const staysOutWith = (closing: string | undefined): boolean => settledAs(closing) || closing === CLOSING.ruled_defect || closing === STOPS.check_lacking;
/** Whether a case is out, or has just stopped, because the executor lacks a check that it needs. */
const lacksCheck = (c: CaseState): boolean => c.lacks !== undefined && (c.stage === 'stopped' && c.stop_kind === 'check_lacking' || leftFor(c) === STOPS.check_lacking);

/** Whether what is on record shows that a case is not supported, by the rules of today (functions/unsupported.ts): the mark of its record has a sentence of the specification, or the analysis of its last failed run has both quotes. */
async function shownAsUnsupported(state: PipelineState, c: CaseState): Promise<boolean> {
  const name = `${c.recompose.index}.json`, record = await readJson(existsSync(join(acceptedDir(state), name)) ? join(acceptedDir(state), name) : join(state.records_dir, name)).catch(() => null);
  if (markedUnsupported(record)) return true;
  const last = await lastFailedRun(state, c);
  return last?.notes !== undefined && shownUnsupported(await noteIn(c, last.notes));
}
/**
 * Of these cases, those that are out and whose plan runs once more as it is under this version: an analysis had laid the last failure on the device, and either nobody had asked it what shows the function at work, or it has all three quotes and there
 * was no way for its case to go. An earlier version had closed the case for want of another plan, or somebody by hand. Where the case has gone to the devices with another plan since, whoever closed it knew of that, and what he found can be something else than
 * what the older plan failed at (a case of a delivered compile, 2026-12-25): his closing stands, and nothing runs, unless the plan that failed is the one in its folder. `unshown`: those closed as not supported, or as a defect of the device, of which nothing on record shows that. Their closing does not stand in any case.
 * What was closed as a defect of the device with all three quotes stays out where its runs show one as they are counted now. A case whose rounds were used up gets no writer behind that run (`spent`).
 */
async function runOnce(state: PipelineState, cases: readonly CaseState[], unshown: ReadonlySet<CaseState>): Promise<Map<CaseState, { plan: string; again: NonNullable<CaseState['again']>; failed: FailedRun }>> {
  const out = new Map<CaseState, { plan: string; again: NonNullable<CaseState['again']>; failed: FailedRun }>();
  for (const c of cases) {
    const why = c.stage === 'excluded' && !c.next_round ? c.excluded : undefined, asDefect = leftAsDefect(why);
    if (why === undefined || !asDefect && c.gave_up === undefined && !leftUnsolved(why) && !unshown.has(c) || asDefect && c.device_defect?.in_force !== undefined && !unshown.has(c)) continue;
    const last = await lastFailedRun(state, c), kept = last?.notes === undefined ? null : await planIn(dirname(last.dir), c.plan.item, c.plan.index);
    // The plan in the folder of the case is the plan of the case: whoever puts the one that failed back there says that it counts, and not the later one.
    if (kept === null || !last!.newest && (!asDefect && !await passedLast(state, c) || ![await workNow(c), workOf(await ranLast(state, c))].includes(workOf(kept.plan) ?? undefined))) continue;
    const note = await analysisNow(state, c, last!.dir) ?? await noteIn(c, last!.notes!);
    const count = await countOf(state, c, workOf(kept.plan) ?? undefined);
    // Of a closing as a defect that does not stand the count of all its runs says whether the plan runs again, whatever the last of them shows.
    if (count === undefined || !(asDefect && unshown.has(c) && nextOf(count) === 'again') && (note?.attribution !== 'target_side' || note.defect_candidate?.in_force === null)) continue;
    const spent = usedRounds(c) >= MAX_ROUNDS ? roundsUsedUp(c, vocabLabel('verdict', 'fail')) : undefined, words = unshown.has(c) ? spent : why, gaveUp = unshown.has(c) ? spent : c.gave_up;
    out.set(c, { plan: kept.file, failed: last!, again: { ...(words === undefined ? {} : { closed: { why: words, ...(c.device_defect ? { defect: c.device_defect } : {}), ...(gaveUp === undefined ? {} : { gave_up: gaveUp }) } }), ...(!asDefect && words !== undefined || gaveUp !== undefined || spent !== undefined ? { spent: words! } : {}) } });
  }
  return out;
}

/**
 * Goes on with the compile of this folder under the pack that is installed now (decision 261): what the folder holds is kept, and the Hub
 * judges it again. A plan run is opened anew on the recomposition the compile has, by the tools and the checks of the pack as it is now;
 * every plan that was ready is carried into it from the plan run it was written in, as it is, and is judged at the merge like any other.
 * A case the flow had stopped or left out under the pack before is taken in again: with its ready plan where it has one, else to be
 * written (a fix of the pack reaches it). The ready file of a case that stopped in a rework is the plan the device failed, so that case is
 * written, from the draft it stopped with. A case that used its rounds is written again too, with its last plan, device returns and analysis:
 * the same plan would fail the same way and cost a round. So is a case that failed in the round that is back, when the compile stopped before its rework. A
 * plan that was handed in and not judged yet is judged now. One that an audit of the pack before sent back, and that nobody has changed since, is audited by this one before a writer gets it: the new audit
 * may let it go, and where it does not, the writer has its reason. A case a writer was at work on is written again. A case that is out for a conflict, as not supported or as a defect of the device (settledAs)
 * stays out, and is written again once scope.md has a decision on it, or where its analysis did not give the conflict as the cause. One that an earlier version, or somebody's hand, closed after an analysis had laid its last failure on the device runs once more with the
 * plan of that run, as it is (runOnce). A case whose failure the user has ruled a defect of the device stays out for as long as that
 * stands in scope.md, whatever stage it was at, and is written again once it does not. A case that needs a check which its executor did not have stays out until the run that is opened here has an executor with that check. Nothing is
 * set aside and nothing is deleted.
 *
 * With `recompose` the manuals or the recomposition pack were published again: a recomposition run is opened too, and what the compile has is compared case by
 * case. A record whose manual texts all stand as they were is handed in again without a model, and its plan goes on from there; any other is made again.
 *
 * With `documents` nothing is new but a revision of the rules of the executor or of the configuration of the environment. What it says is known when the run is open: the Hub gives these documents to a run alone. Where it says what the
 * round's says, the compile stays as it is. With `compare` it does so where they say something else too, and the answer says that they do (`differs`): a compile that was delivered is not run anew for that alone.
 */
export async function renew(state: PipelineState, open: Record<string, unknown>, launch: { booking?: string; bookingAcquired?: boolean; recompose?: boolean; documents?: boolean; compare?: boolean; opened?: string }, g: Gates): Promise<Step> {
  checkOpen(state, open);
  const ready = (c: CaseState): string => join('cases', c.k, 'ready', `${c.plan.index}.json`);
  for (const c of state.cases) if (c.audit_advice !== undefined) await numberAdvice(c);
  // What writers were at for commands that the devices refused begins anew as well: the finished plan is the plan of the case again, and is held against what is back in the run that is opened now. A new plan
  // that a writer has handed in and the checks have taken stays the plan of its case.
  const notJudged: CaseState[] = [];
  for (const c of state.cases) if (c.finished !== undefined && c.stop_kind !== 'defect_ruled' && c.stage !== 'auditing' && !auditOpen(c.stop_kind)) {
    const { anew, places = [] } = c.finished;
    if (!await asItWas(c, '编译换到了新的版本')) continue;
    // The number is that of the writer who was at work, and this plan is not his (planName).
    if (anew) { notJudged.push(c); c.attempts.write = 0; }
    c.owed_refused = [...new Set([...c.owed_refused ?? [], ...places])];
    delete c.heard; c.told_refused = c.told_refused?.filter((place) => !places.includes(place));
    if (!c.told_refused?.length) delete c.told_refused;
  }
  // One that was put back so in the launch before, and whose check was still to come, goes the same way under new manuals: its record is handed in first, and only what is ready or waits for its audit goes along with that.
  for (const c of state.cases) { if (launch.recompose && c.outputs_told && c.stage === 'accepted' && c.after_record?.plan !== undefined && !c.after_record.taken) { notJudged.push(c); c.attempts.write = 0; } delete c.outputs_told; }
  // What writers were at for the advice of an audit begins anew: the plan that had passed is the plan of the case again, and the audit of now judges it.
  for (const c of state.cases) if (c.had_passed !== undefined && c.stage !== 'ready' && (c.stage !== 'excluded' || c.next_round || WAITS.has(c.stop_kind)) && c.record_accepted !== false && c.after_record === undefined && !decidedOn(c, leftFor(c), await scopeCard())) {
    const { refused_pass } = c;
    if (!await backToPassed(c, '')) continue;
    c.review!.pop(); delete c.audit_advice; delete c.went_back; delete c.excluded; delete c.next_round;
    if (refused_pass) c.refused_pass = refused_pass;
  }
  // The finished plans that are left stand beside a new one that waits for its audit, and go along to fall back on. They are read here, for the new one can take their place before the runs change. A new one whose audit was
  // only under way has not waited yet: it has its two tries in the run to come as in any other.
  const finishedOf = (c: CaseState): CaseState['finished'] => c.finished ?? (launch.recompose ? c.after_record?.finished : undefined);
  const beside = new Map(await Promise.all(state.cases.filter((c) => finishedOf(c) !== undefined && c.stop_kind !== 'defect_ruled' && existsSync(ready(c))).map(async (c) => { const { was, ...finished } = finishedOf(c)!, plans = { ...was }; newRounds(plans); return [c, { finished: { ...finished, was: plans, anew: true as const, ...(auditOpen(c.stop_kind) ? { waited: true as const } : {}) }, plan: await readFile(ready(c)) }] as const; })));
  const passed = new Set(state.cases.filter((c) => c.device_passed === true)), unnoted = state.cases.filter((c) => c.stage === 'ready' && !passed.has(c));
  // Until 3.43.0 a pass was noted only where another case had failed in the same round. Of the others the returns say it, as long as the plan is the one that ran there.
  const ranLast = unnoted.length ? await newestVerdicts(process.cwd(), roundDirectories(state), state.plan_dir, state.whole_aside) : null;
  for (const c of unnoted) {
    const last = ranLast!.get(c.autoid), ran = last?.verdict === 'pass' ? await planIn(dirname(last.returns), c.plan.item, c.plan.index) : null;
    if (ran !== null && isPlan(planDigest(await readFile(ready(c))), await readFile(ran.file))) passed.add(c);
  }
  // What the devices said of the round that is back and has not been reworked yet. The compile may have stopped before it was read.
  const said = await roundBack(state);
  const blamed = culprits([...(said ?? new Map()).values()].map((found) => found.row));
  const handedIn: CaseState[] = [], unread = new Set<CaseState>();
  const back: CaseState[] = [], recordBefore: CaseState[] = [], again = new Map<CaseState, FailedRun>();
  // The record of a case that waits was on its way when the renewal before this one ended. It is taken along again to a new recomposition run, or goes on to the one it is at.
  if (launch.recompose) for (const c of state.cases) if (c.after_record?.waits !== undefined) {
    const { waits } = c.after_record;
    delete c.after_record; delete c.stopped; delete c.stop_kind; delete c.hand_in; delete c.deferred_record;
    c.record_accepted = true; exclude(c, waits);
  }
  const card = await scopeCard(), ruledOff = await ruledDefects(state, state.cases), waiting = state.cases.filter((c) => settledAs(leftFor(c)) && !ruledOff.has(c));
  // The executor had no check for what these expect. Whether the one of the run that is opened now has it is known when that run is open.
  const lacking = state.cases.filter((c) => lacksCheck(c) && !ruledOff.has(c) && !decidedOn(c, STOPS.check_lacking, card));
  const withdrawn = new Set(state.cases.filter((c) => leftFor(c) === CLOSING.ruled_defect && !ruledOff.has(c))), leftBefore = new Set([...waiting, ...ruledOff.keys(), ...withdrawn, ...lacking]);
  const ruled = new Set(waiting.filter((c) => decidedOn(c, leftFor(c), card)));
  // So does a case that was left out for a conflict its analyses had not settled: that of its last round alone named a line of a specification, or an earlier pack did not ask for the cause.
  const unsettled = new Set<CaseState>();
  // People read these closings in the words of today, whatever version wrote them.
  for (const c of waiting) if (leftForConflict(c.excluded)) c.excluded = CLOSING.author_conflict; else if (leftAsUnsupported(c.excluded)) c.excluded = CLOSING.unsupported;
  // The versions up to 3.44.1 wrote of used up rounds without the name of that end, and people closed cases in words of their own. The rounds that tell it begin anew below, and the closing can stand through that.
  for (const c of state.cases) if (c.stage === 'excluded' && c.gave_up !== undefined && c.gave_up === c.excluded && usedRounds(c) >= MAX_ROUNDS && !settledAs(c.excluded) && !c.excluded.startsWith(CLOSING.authoring_failure)) c.excluded = c.gave_up = `${CLOSING.authoring_failure}：${c.excluded}`;
  for (const c of waiting) if (leftForConflict(c.excluded) && !ruled.has(c)) {
    const last = await lastFailedRun(state, c);
    if (last?.notes === undefined) continue;
    // An earlier pack left it to a ruling. Its quotes were checked then.
    if (shownUnsupported(await noteIn(c, last.notes))) c.excluded = CLOSING.unsupported;
    else if (!(await conflictSettled(c, last.notes))) unsettled.add(c);
  }
  // An earlier version took the mark of a recomposition for what a specification says, though it named no sentence of one. In a compile of 2026-12-24 that was the title of the mind map, and the two cases that it closed were none of this kind.
  const unshown = new Set<CaseState>(), uncounted = new Set<CaseState>();
  for (const c of waiting) if (c.excluded === CLOSING.unsupported && !ruled.has(c) && !await shownAsUnsupported(state, c)) { unsettled.add(c); unshown.add(c); }
  // Up to 3.48.0 what failed could count for what shows the function at work, and so could a run of which nobody knows whether the device had the configuration of the plan. The runs are counted anew.
  for (const c of waiting) if (leftAsDefect(c.excluded) && !ruled.has(c) && c.device_defect?.in_force !== undefined) {
    const now = await countedNow(state, c, c.device_defect);
    if (now === null) { unsettled.add(c); unshown.add(c); uncounted.add(c); } else c.device_defect = now;
  }
  const staysOut = new Set([...waiting.filter((c) => !ruled.has(c) && !unsettled.has(c)), ...lacking]);
  // An earlier pack used up the rounds of a case whose last run shows what its manual says too: the device does not do this. New rounds would only show it again.
  const shownBefore: CaseState[] = [];
  for (const c of state.cases) if (c.stage === 'excluded' && c.gave_up !== undefined && !leftBefore.has(c) && !decidedOn(c, CLOSING.unsupported, card)) {
    const last = await lastFailedRun(state, c), ranIn = last?.notes === undefined ? undefined : (await rowsOfRound(last.dir))?.get(c.autoid);
    // Both quotes are checked as after any run: a note that an earlier pack took in may hold a sentence that stands nowhere.
    if (ranIn === undefined || (await inConflict(state, [c], new Map([[c.autoid, ranIn]]), last!.notes, g)).get(c) !== CLOSING.unsupported) continue;
    delete c.gave_up; c.excluded = CLOSING.unsupported; shownBefore.push(c); leftBefore.add(c); staysOut.add(c);
  }
  // Somebody closed a case although it had passed the last time it ran: the plan goes around what the author asks for, or the user has decided that it does not count (seven cases of a compile on 2026-12-25). Nothing brings it back with that plan. Where
  // the plan is taken out of the folder of the case, a writer begins it anew, and no model is told of the runs that passed. The program itself closes a case so only where an audit has refused the plan.
  const heldBack: CaseState[] = [];
  for (const c of state.cases) if (c.stage === 'excluded' && c.gave_up !== undefined && !leftBefore.has(c) && !c.refused_pass && c.audit_note === undefined && !c.audit_rounds && !c.unwritten_rounds && await passedLast(state, c)) {
    if (!existsSync(ready(c))) c.passes_off = await passedReturns(state, c);
    else if (!decidedOn(c, leftFor(c), card)) { heldBack.push(c); leftBefore.add(c); staysOut.add(c); }
  }
  // What ended with the round that is back stays out from here on, as a rework would have left it. What the runs show of the device is counted as there.
  const failedNow = said === null ? [] : state.cases.filter((c) => { const row = c.stage === 'ready' && (inRun(c) || c.failed_in !== undefined) && !ruledOff.has(c) ? said.get(c.autoid)?.row : undefined; return row !== undefined && failedRow(row, blamed); });
  const waitsNow = await toRuleOn(state, failedNow, said ?? new Map(), join(roundDirectory(state.plan_dir), NOTES_DIRECTORY), g);
  const ways = await waysOf(state, said === null ? [] : (await toCount(state, said)).filter((c) => !waitsNow.has(c))), goesOn = onWay(ways, 'again'), passedSince = onWay(ways, 'passed'), backToWriter = onWay(ways, 'as_ever');
  for (const c of onWay(ways, 'defect')) waitsNow.set(c, { why: CLOSING.device_defect, defect: ways.get(c)!.defect });
  // Nobody writes for a case whose rounds were used up before its plan ran again.
  for (const c of new Set([...backToWriter, ...failedNow.filter((one) => one.again !== undefined && !ways.has(one) && !waitsNow.has(one))])) {
    const why = await leavesWith(c, c.again, ways.get(c), join(roundDirectory(state.plan_dir), NOTES_DIRECTORY)), shown = ways.get(c)?.defect ?? c.again?.closed?.defect;
    if (why !== undefined) waitsNow.set(c, { why, gave_up: why, ...(leftAsDefect(why) && shown ? { defect: shown } : {}) });
  }
  const ranOnce = await runOnce(state, state.cases.filter((c) => !ruledOff.has(c) && !withdrawn.has(c) && !decidedOn(c, leftFor(c), card)), unshown);
  for (const c of ranOnce.keys()) staysOut.delete(c);
  const toRule = [...waitsNow.keys()], closedAs = (why: string): CaseState[] => toRule.filter((c) => waitsNow.get(c)!.why === why), refusedNow = [...closedAs(CLOSING.unsupported), ...shownBefore], defectsNow = closedAs(CLOSING.device_defect), conflictsNow = closedAs(CLOSING.author_conflict);
  for (const c of [...toRule, ...ruledOff.keys()]) staysOut.add(c);
  // Left out by whoever launched the compile, not by the flow: the cases the open record leaves out that the pipeline never had.
  const had = new Set(state.cases.map((c) => c.autoid)), leftOut = recordedExclude(open).filter((autoid) => !had.has(autoid));
  const trees = launch.recompose ? await treesRead(state) : [], corrected: CaseState[] = [], checkedNow: CaseState[] = [];
  const stayOut = (): void => {
    for (const [c, closing] of waitsNow) if (staysOut.has(c)) { noteClosing(c, closing); exclude(c, closing.why); }
    // The record of one that was out before may be on its way to the run the compile is at. It goes on there (waitOutside).
    for (const c of lacking) if (staysOut.has(c) && c.after_record?.waits === undefined) exclude(c, STOPS.check_lacking);
    for (const [c, words] of ruledOff) { c.defect_ruled = words; if (c.after_record?.waits === CLOSING.ruled_defect) continue; delete c.after_record; exclude(c, CLOSING.ruled_defect); }
  };
  const nobodyLeft = (): boolean => state.cases.every((c) => staysOut.has(c));
  const asItIs = (facts: { came: Came[] }): Step => { stayOut(); return { ...summary(state, []), ...facts, kept: true }; };
  const nothingToDo = (): { came: Came[] } => { const out = [...staysOut].filter((c) => !ruledOff.has(c)), at = (test: (closing: string | undefined) => boolean): number => out.filter((c) => !lacking.includes(c) && test(waitsNow.get(c)?.why ?? leftFor(c))).length; return brought('nothing_to_compile', { ruled: ruledOff.size, defects: at(leftAsDefect), unsupported: at(leftAsUnsupported), lacking: out.filter((c) => lacking.includes(c)).length, conflicts: at(leftForConflict) }); };
  if (nobodyLeft() && !launch.recompose && !lacking.length) return asItIs(nothingToDo());
  let base = '', opened: Awaited<ReturnType<typeof newPlanRun>>, tree: TreeTexts | null = null;
  for (;;) {
    let n = 1;
    while (existsSync(join(workRoot(state), `renew-${n}`))) n++;
    base = join(workRoot(state), `renew-${n}`);
    await mkdir(base, { recursive: true });
    try {
      // The Hub opens no run without a case. Where all of them wait, the new manuals are read with all of them.
      opened = await newPlanRun(state, open, base, [], '新的脚本编写运行', g, { exclude: [...leftOut, ...(nobodyLeft() ? [] : [...staysOut].map((c) => c.autoid))], ...launch });
      if (opened.recompose) tree = await readTreeTexts(opened.recompose.dir);
      if (opened.recompose && !tree) throw ofKind({ kind: 'run_lacks', what: 'manuals' }, new CallFailure('invalid_parameters', `新的用例重组运行 ${opened.recompose.run} 没有带回手册和命令树`, '保留原来的编译，请维护者检查这个运行'));
    } catch (error) {
      await rm(base, { recursive: true, force: true });
      throw error;
    }
    if (launch.documents && await sameInputs([state.plan_dir], [opened.planDir]) && await sameDocuments(state.plan_dir, opened.planDir)) {
      const now = await readJson(opened.openFile).catch(() => null);
      state.same_documents = DOCUMENT_SLOTS.flatMap((slot) => (isRecord(now) && typeof now[slot] === 'string' ? [now[slot]] : []));
      await rm(base, { recursive: true, force: true });
      return { ...summary(state, []), ...brought('same_documents'), kept: true };
    }
    if (launch.compare) { const read = (await Promise.all([state.plan_dir, opened.planDir].map(documentsRead))).every(Boolean); await rm(base, { recursive: true, force: true }); return { ...summary(state, []), kept: true, differs: true, ...(read ? {} : { unread: true as const }) }; }
    // What some of them wait for, the executor of this run has: they are taken in again.
    const checks = lacking.some((c) => staysOut.has(c)) ? await checksOfRun(opened.planDir) : null, able = lacking.filter((c) => staysOut.has(c) && checks?.lacks !== undefined && !checks.lacks.includes(c.lacks!));
    if (able.length) { await rm(base, { recursive: true, force: true }); for (const c of able) { staysOut.delete(c); checkedNow.push(c); } continue; }
    if (!opened.recompose || !tree) {
      if (!nobodyLeft()) break;
      await rm(base, { recursive: true, force: true });
      return asItIs(nothingToDo());
    }
    // The Hub was reading the same manuals again: the runs the compile has read them already.
    if (await sameInputs([state.plan_dir, state.recompose_dir], [opened.planDir, opened.recompose.dir])) { await rm(base, { recursive: true, force: true }); return asItIs(brought('same_manuals')); }
    // A conflict with a text of the manuals that is another one now is no conflict any more: the case is taken in again, as one that was ruled on.
    const gone: CaseState[] = [];
    for (const c of staysOut) { const quoted = ruledOff.has(c) || lacking.includes(c) ? undefined : await conflictOf(state, c); if (quoted !== undefined && underTree(quoted, trees, tree).changed.length) gone.push(c); }
    if (!gone.length && !nobodyLeft()) break;
    await rm(base, { recursive: true, force: true });
    if (!gone.length) return asItIs(nothingToDo());
    for (const c of gone) { staysOut.delete(c); ruled.add(c); corrected.push(c); }
  }
  stayOut();
  // They can be drafts, and the carry of the ready plans takes none: they go along as plans that wait for their audit. That is said of them only here, where the run is certain to change: a compile that stays as it is has given no such audit out,
  // and no launch could go on from a state that says so.
  for (const c of notJudged) if (c.stage === 'accepted') { delete c.after_record; c.stage = 'auditing'; }
  for (const c of [...ruled, ...withdrawn, ...checkedNow]) if (c.after_record?.waits !== undefined) delete c.after_record.waits;
  recomposeRefused(state);
  // The manuals alone may be new: then the audit asks what it asked before.
  const packOf = async (dir: string): Promise<unknown> => { const run = await readJson(join(dir, 'run.json')).catch(() => null); return isRecord(run) ? run.pack : undefined; };
  const packBefore = await packOf(state.plan_dir), otherPack = packBefore === undefined || packBefore !== await packOf(opened.planDir);
  for (const c of state.cases) {
    if (c.record_accepted === undefined && recordAccepted(c)) c.record_accepted = true;
    // Its audit came to no end: the plan is as its writer handed it in, and is judged now.
    if (auditOpen(c.stop_kind) && (c.stage === 'excluded' || c.stage === 'stopped')) { c.stage = 'auditing'; back.push(c); delete c.excluded; delete c.stopped; delete c.stop_kind; }
    // The renewal before this one was not over for this case: what it took along, a record or a finished plan, still waits for its check. Under the same
    // recomposition it goes on from there. Under a new one what was taken along is taken along again; a plan whose record was to be made anew is not among it.
    const held = c.after_record;
    // So does one whose record is finished and was handed in, of which the Hub gave no answer or none is known: no recomposer makes it again (handInAgain).
    if (!launch.recompose && held === undefined && c.hand_in !== undefined && (c.stage === 'recomposing' || c.stop_kind === 'record_unanswered')) { c.stage = 'recomposing'; delete c.stopped; delete c.stop_kind; delete c.excluded; continue; }
    if (held?.taken && (c.stage === 'accepted' || c.stage === 'recomposing' || c.stage === 'stopped' && c.hand_in !== undefined)) {
      if (!launch.recompose) continue;
      delete c.after_record; delete c.stopped; delete c.stop_kind;
      if (held.carry === undefined) delete c.carry; else c.carry = held.carry;
      if (held.passed) passed.add(c);
      c.record_accepted = true; c.stage = held.plan === 'ready' ? 'ready' : 'accepted';
      if (held.plan === 'handed_in') handedIn.push(c);
    }
    // What an audit found goes along. The plan it was about is audited first, where nobody has changed it and the pack is another one; the same pack has judged it, and it goes to a writer with what was found.
    const note = ['accepted', 'writing', 'stopped', 'excluded'].includes(c.stage) && c.record_accepted !== false && c.after_record === undefined && !leftBefore.has(c) ? c.audit_note : undefined;
    const audited = note === undefined ? null : await writerBytes(writerFile(c)).catch(() => null), untouched = audited !== null && (c.stage !== 'writing' || isPlan(c.draft_sha256, audited));
    const auditFirst = untouched && otherPack, judged = untouched && !otherPack;
    // Its first sentence tells a writer to change the plan. What is told of it now is what was found.
    if (note !== undefined && !judged) c.audit_before = note.replace(/^(?:An independent audit .*? and keep the rest\.)?\s*/, `An audit${otherPack ? ' under an earlier version of the pack' : ''} sent the plan of this case back, as the plan was then.\n`);
    if (auditFirst) {
      if (isPlan(c.passed_sha256, audited!)) passed.add(c);
      // The finding beside that run is the one of the audit that sent this plan back.
      if (c.refused_pass !== undefined && c.refused_pass.why === foundIn(note)) c.refused_pass.again = true;
      if (c.stage === 'stopped' || c.stage === 'excluded') { back.push(c); delete c.stopped; delete c.stop_kind; delete c.excluded; delete c.decision; }
      c.stage = 'auditing'; c.attempts.write = 0; delete c.carry;
      noteOnce(c, '以前版本的审核退回过这份自动化用例，之后没有改动；现在重新检查和审核，没有通过才重新编写');
    }
    const oncePlan = c.stage === 'excluded' && !staysOut.has(c) ? ranOnce.get(c) : undefined;
    if (oncePlan) {
      await takePlan(state, c, oncePlan.plan);
      c.again = oncePlan.again; c.stage = 'ready'; passed.delete(c); back.push(c);
      for (const key of ['excluded', 'gave_up', 'stopped', 'stop_kind', 'decision', 'not_again'] as const) delete c[key];
    }
    const row = c.stage === 'ready' && !oncePlan ? said?.get(c.autoid)?.row : undefined, lost = row !== undefined && !goesOn.includes(c) && !passedSince.includes(c) && (failedRow(row, blamed) || backToWriter.includes(c));
    if (passedSince.includes(c) || row?.verdict === 'pass' && !lost) passed.add(c); else if (row !== undefined) passed.delete(c);
    // A plan of which a run came to no conclusion has been on the devices: a writer that gets it is told so (heldWas).
    if (row !== undefined && !lost && unjudged(row) && !hadNoTurn(row)) c.unsettled_rounds ??= 0;
    // Where the run of such a plan is back and says nothing of the device, the case is one like any other (rework).
    if (goesOn.includes(c)) c.again ??= {}; else if (lost || passedSince.includes(c) || row !== undefined && !ways.has(c)) delete c.again;
    const last = (c.stage === 'excluded' && !staysOut.has(c) && (c.gave_up !== undefined || ruled.has(c) || unsettled.has(c) || withdrawn.has(c)) || lost) && existsSync(ready(c)) ? await lastFailedRun(state, c) : null;
    // A plan of which no run came to a conclusion has not failed: it is taken along as it is.
    const failed = last?.newest || backToWriter.includes(c) ? last : null;
    if (failed) again.set(c, failed);
    if (failed && lost) unread.add(c);
    const stale = c.stopped !== undefined && c.ready_sha256 === undefined && (c.prior?.length ?? 0) > 0;
    // Its writer left nothing new: the file still holds the plan that ran. The finished plan is that one only where it is the plan of the last round: another one can have been finished since, and the case have left before that ran.
    const left = stale && existsSync(ready(c)) ? await writerBytes(writerFile(c)).catch(() => null) : null, before = c.prior?.length ? join(c.prior.at(-1)!.plans, `${c.plan.index}.json`) : null;
    const ran = left !== null && isPlan(planDigest(await readFile(ready(c))), left) && (before === null || !existsSync(before) || await sameWork(ready(c), before, collapseJsonText));
    if (ran) await giveBackRun(state, c);
    if (c.stage === 'stopped' || (c.stage === 'excluded' && !staysOut.has(c))) {
      // The earlier pack's verdict is reopened under a new pack (decision 261), so the words of its checks are not said to the next writer: the rule they name may not be there any more.
      // A call without an answer is no verdict: the next recomposer is told what this one was, as where the renewal finds the case waiting for one or one at work on it.
      if (c.stopped !== undefined && c.stop_kind !== 'recompose_unanswered') delete c.carry;
      if (ran) { const same = sameAgain(c); if (same !== null) c.carry = same; }
      delete c.stopped; delete c.stop_kind; delete c.excluded; delete c.decision; delete c.lacks;
      // One whose record was to be made again has no plan to go on with: the ready file is the plan of the record before. Nor has one whose ready file is a draft, which stands there from the time a writer was asked about it (writeEnded): it was never finished.
      // The record of a case that waited could not go along: it is in place, for a recomposer to go on from.
      const taken = c.record_accepted !== false;
      if (!taken && leftBefore.has(c) && existsSync(join(state.records_dir, `${c.recompose.index}.json`))) { c.after_record = {}; recordBefore.push(c); }
      c.stage = taken && existsSync(ready(c)) && !isPlanIr(await readJson(ready(c)).catch(() => null)) && !again.has(c) && !stale && !judged && c.after_record === undefined ? 'ready' : c.record_accepted ? 'accepted' : 'queued';
      c.attempts = { recompose: c.record_accepted ? c.attempts.recompose : 0, write: 0 };
      back.push(c);
    } else if (c.stage === 'ready' && again.has(c)) { c.stage = 'accepted'; c.attempts.write = 0; }
    // A plan that was taken along and whose audit under the last pack was not over, in the form that audit reads: it is bound to the record the Hub has now. A draft is handed in again below.
    else if (c.stage === 'auditing' && (c.taken_along || passed.has(c)) && !isPlanIr(await readJson(writerFile(c)).catch(() => null))) { await makeWhole(c); await mkdir(dirname(ready(c)), { recursive: true }); await replaceFile(ready(c), await readFile(writerFile(c))); c.stage = 'ready'; }
    else if (c.stage === 'auditing' && await sameWork(ready(c), writerFile(c))) c.stage = 'ready';
    else if (c.stage === 'auditing') { c.stage = 'accepted'; await giveBackDraft(state, c); if (!isPlanIr(await readJson(writerFile(c)).catch(() => null))) c.attempts.write = 0; else if (!auditFirst) handedIn.push(c); }
    else if (c.stage === 'writing') {
      c.stage = 'accepted'; c.attempts.write = 0;
      const left = await writerBytes(writerFile(c)).catch(() => null), same = left !== null && isPlan(c.ran_sha256, left) ? sameAgain(c) : null;
      if (same === null) delete c.carry; else c.carry = same;
      if (left === null || !isPlan(c.draft_sha256, left)) delete c.unsettled_rounds;
    }
    else if (c.stage === 'recomposing') { c.stage = 'queued'; c.attempts.recompose = 0; }
    if (auditFirst) handedIn.push(c);
    if (judged) c.carry = note!; else delete c.audit_note;
    if (c.stage !== 'ready') { delete c.ready_sha256; delete c.action; }
    delete c.pending;
    // The Hub may judge a batch as a whole now: it is taken apart again only where it does not.
    delete c.part; delete c.record_asked;
    delete c.hand_in;
    delete c.deferred_record;
    // What the devices said was said of the workbooks of the runs before: under the new run every case is verified again, what passed in the run for delivery (passed_before) and the rest with its rounds. That a plan has
    // passed stays known until then: it is shown to the writers of cases like it, and a plan sent through a second renewal is still one that passed.
    const closed = staysOut.has(c) ? c.gave_up : undefined;
    newRounds(c);
    if (closed !== undefined) c.gave_up = closed;
    delete c.next_round; delete c.passed_in; delete c.whole; delete c.passed_before; delete c.failed_in; delete c.hub_refused;
    if (c.stage !== 'excluded') { delete c.defect_ruled; delete c.device_defect; }
    if (passed.has(c) && c.stage === 'ready') c.device_passed = true; else delete c.device_passed;
  }
  delete state.volume; delete state.rounds; delete state.whole; delete state.whole_before;
  const members = state.cases.filter((c) => c.stage === 'ready');
  // The plan run a ready plan was written in: the newest of the compile's plan runs that has the case. Its record of the case is what the
  // carry compares with the new run's.
  const bySource = await sourcesOf(state, members, new Set(members));
  let isShell: IsShell;
  const carriedBy: Carried = new Map();
  // The failure behind which a plan runs again as it is belongs to the history of its case, too.
  const behind = new Map<CaseState, FailedRun>([...ranOnce].map(([c, { failed }]) => [c, failed]));
  for (const c of goesOn) { const failed = await lastFailedRun(state, c); if (failed?.newest) behind.set(c, failed); }
  const keepPriorPlans = async (): Promise<void> => {
    if (again.size || behind.size) await mkdir(join(base, 'prior-plans'), { recursive: true });
    for (const [c, failed] of [...again, ...behind]) if (!inHistory(c, failed)) await writeFile(join(base, 'prior-plans', `${c.plan.index}.json`), collapseJsonText(planText({ ...((await readJson(ready(c))) as Record<string, unknown>), plan_run: failed.planRun })));
  };
  try {
    isShell = await shellsOf(opened.planDir);
    if (opened.recompose) {
      const items = new Set((await itemFiles(opened.recompose.dir)).map((row) => String(row.value.id))), lost = state.cases.find((c) => c.stage !== 'excluded' && !items.has(c.recompose.item));
      if (lost) throw ofKind({ kind: 'run_lacks', what: 'case', autoid: lost.autoid }, new CallFailure('invalid_parameters', `新的用例重组运行 ${opened.recompose.run} 里没有测试用例 ${lost.autoid}（${lost.recompose.item}）`, '保留原来的编译，请维护者检查这个运行'));
    } else await keepPriorPlans();
    for (const [index, [source, cases]] of tree ? [] : [...bySource].entries()) {
      const plans = join(base, `source-plans-${index + 1}`), into = join(base, `carried-${index + 1}`);
      await mkdir(plans, { recursive: true });
      for (const c of cases) {
        const plan = await readJson(ready(c)), wide = withHostWidth(plan, isShell), into = join(plans, `${c.plan.index}.json`);
        if (wide === plan) await copyFile(ready(c), into); else await writeFile(into, JSON.stringify(wide, null, 2) + '\n');
      }
      for (const [autoid, row] of await carryPlans(state, base, opened.planDir, [], g, { source, plans, into })) carriedBy.set(autoid, row);
    }
  } catch (error) {
    await rm(base, { recursive: true, force: true });
    throw error;
  }
  const stale = await plansAsNow(state, join(base, 'before'), trees, tree, isShell);
  if (tree) await keepPriorPlans();
  await switchRun(state, opened.target, opened.planDir, opened.openFile);
  // It has not been judged in the run that is open now, and its rounds begin anew like those of its case. Under new manuals the case has no record there yet that it could be checked against: it goes along with the new one (takeRecordsAlong).
  if (!tree) for (const [c, { finished, plan }] of beside) if (c.stage !== 'excluded' && !again.has(c)) { await replaceFile(ready(c), plan); c.finished = finished; }
  delete state.same_documents;
  const records = opened.recompose ? await switchRecomposition(state, opened.recompose, base) : null;
  // What passed in its newest run on this build is not run again in this round: once its audit is over it is left out (reopen), and the run for delivery verifies it. Of 75 cases 49 had
  // passed when a compile went on under a newer pack on 2026-12-24, and running them again took the test environment an hour.
  const proved = members.filter((c) => c.device_passed && c.again === undefined), newest = proved.length ? await newestVerdicts(process.cwd(), roundDirectories(state), state.plan_dir, state.whole_aside) : null;
  for (const c of proved) { const last = newest!.get(c.autoid); if (last?.verdict === 'pass') c.passed_before = last.returns; }
  const record = async (c: CaseState, failed: FailedRun): Promise<string[]> => {
    const others = await repliesOfOthers(failed);
    if (!inHistory(c, failed)) addRun(c, { plans: join(base, 'prior-plans'), returns: failed.dir, ...(failed.notes ? { notes: failed.notes } : {}), ...(failed.attribution && isAttribution(failed.attribution) ? { attribution: failed.attribution } : {}), ...(others.length ? { misread: true as const } : {}) });
    return others;
  };
  for (const [c, failed] of behind) await record(c, failed);
  for (const [c, failed] of again) {
    // The ruling on a case can come while its writers are at work: that run is behind it then, and its file holds a later draft.
    const recorded = inHistory(c, failed), others = await record(c, failed), fault = ways.get(c)?.fault;
    if (fault) await layOnPlan(c, fault);
    if (ways.get(c)?.settled) c.prior!.at(-1)!.settled = true;
    if (!recorded) await giveBackRun(state, c);
    const unsent = neverSent(failed.row) ? await runnerSaid(failed) : '';
    const why = others.length ? `The checks of the last run were given the replies of other host commands (${others.slice(0, 3).join('; ').slice(0, 300)})` : unsent ? `The runner did not carry the last plan out to its end and handed back no output of a device. Its reason: ${unsent}` : unread.has(c) ? `This case did not pass its last run, and is written again${otherPack ? ' under a newer version of the pack' : ''}. See the task file for its last plan, device returns and failure analysis` : corrected.includes(c) ? 'The manual text that this case was in conflict with is another one now, and the case is written again with new rounds. Nobody has ruled on the conflict. See the task file for its last plan, device returns and failure analysis' : withdrawn.has(c) ? RULING_GONE : ruled.has(c) ? 'The user has ruled on what this case was left out for, and it is written again with new rounds. The ruling is in the task file, beside its last plan, device returns and failure analysis' : uncounted.has(c) ? 'An earlier count of the runs of this case closed it as a defect of the device. Counted again, its runs do not show one. It is written again with new rounds: see the task file for its last plan, device returns and failure analysis' : unsettled.has(c) ? 'This case was left out for a conflict that its failure analyses had not settled. Nobody has ruled on it. It is written again with new rounds: see the task file for its last plan, device returns and failure analysis' : `This case used its device rounds${otherPack ? ' under an earlier version of the pack' : ''} without passing, and is written again with new rounds. See the task file for its last plan, device returns and failure analysis`;
    c.carry = [why, recorded ? c.carry : sameAgain(c)].filter(Boolean).join('. ');
  }
  for (const c of recordBefore) {
    c.after_record = c.carry === undefined ? {} : { carry: c.carry };
    recomposeAgain(c, 'It was not handed in to the run the compile is at, because the case was left out and a text it quotes had changed');
  }
  state.renewed = state.plan_history!.length;
  // the lines read from the devices for the writers are read under the booking the compile is on now
  for (const reads of [state.device_reads, state.host_reads]) if (opened.booking !== undefined && reads) reads.booking = opened.booking;
  // A state of a pack that read no hosts has nothing to read them with. Its writers were told nothing of the hosts, and nobody looked before a batch for what an earlier case had left running there.
  if (!state.device_reads || !state.host_reads) {
    const now = await readJson(opened.openFile).catch(() => null);
    if (isRecord(now)) { state.device_reads ??= await deviceReadsOf(opened.planDir, now); state.host_reads ??= await hostReadsOf(opened.planDir, now); }
  }
  const actions: Action[] = [];
  const { along, audited } = tree ? { along: [] as CaseState[], audited: [] as CaseState[] } : await takeCarried(state, members, carriedBy, g, actions, passed, handedIn);
  if (tree && records) await takeRecordsAlong(state, records, new Map<CaseState, PlanAlong>([...members.map((c): [CaseState, PlanAlong] => [c, { plan: 'ready' }]), ...handedIn.map((c): [CaseState, PlanAlong] => [c, { plan: 'handed_in', ...(beside.has(c) ? { finished: beside.get(c)!.finished } : {}) }])]), stale, passed, trees, tree, g, actions);
  const taken = state.cases.filter((c) => c.after_record?.taken), plansTaken = taken.filter((c) => c.after_record?.plan).length;
  // The plan of a record that is made again is kept as well, and is checked under the new one.
  const plansKept = state.cases.filter((c) => c.after_record?.plan !== undefined && !c.after_record.taken).length;
  // Of the records the compile had, those that a recomposer makes again. The one of a case that stays out is not among them, whatever became of it (waitOutside).
  const anew = records ? [...records.accepted.keys(), ...records.drafts.keys()].filter((c) => c.stage !== 'excluded' && !c.after_record?.taken).length : 0;
  // The plans of records taken along are judged by the commands that follow, a part in each: there can be more of them than one command has time for.
  if (!tree) await fill(state, g, actions, (c, error) => stop(c, `重新创建运行后的编写任务没有生成：${error instanceof Error ? error.message : String(error)}`, 'task_not_made'));
  const step = summary(state, actions), at = (...stages: Stage[]): number => state.cases.filter((c) => stages.includes(c.stage) && !c.after_record?.plan && c.after_record?.waits === undefined).length, toWrite = at('queued', 'recomposing', 'accepted', 'writing');
  const resting = state.cases.filter((c) => c.passed_before !== undefined).length, stillLacking = lacking.filter((c) => staysOut.has(c));
  return { ...step, ...brought('renewed', {
    ...(opened.recompose ? { recompose: true, taken: taken.length, plans: plansTaken, recomposed_again: anew, ...(plansKept ? { plans_kept: plansKept } : {}) } : { ...(otherPack ? {} : { documents: await otherDocuments(open, opened.openFile) }), carried: along.length, audited_again: audited.length }), passed_before: tree ? resting : along.filter((c) => c.passed_before !== undefined).length, back: back.length,
    corrected: some(corrected), checks_now: some(checkedNow), withdrawn: some([...withdrawn]), conflicts: some(conflictsNow), defects: some(defectsNow), not_defects: some([...uncounted]), runs_again: some([...goesOn, ...ranOnce.keys()].filter((c) => c.again !== undefined)), closing_stands: some([...[...ranOnce.keys()].filter((c) => c.not_again !== undefined), ...heldBack.filter((c) => staysOut.has(c))]), unsupported: some(refusedNow), ruled: some([...ruledOff.keys()]), lacking: some(stillLacking), to_write: toWrite, rewritten: toWrite ? again.size : 0,
  }) };
}

/**
 * The round goes on under the booking of the launch: the one it had is over, and this one holds the same devices with the same build (tools/open-compile.ts, roundBooking). Nothing becomes of the cases. The plan run of the round stays the
 * one that the plans are written against, and the runs that judge and merge them come after the new booking from here on (functions/batch-runs.ts, followedBy). A workbook that was merged under the one before and has not run cannot go to
 * the devices any more: its merge is kept in a folder of its own, and its plans are merged again. The record of the round is written last, so a launch after one that was cut off here does the same again.
 */
export async function rebook(state: PipelineState, stateFile: string, openFile: string, to: { booking: string; bookingAcquired?: boolean; installRun?: string }, g: Pick<Gates, 'save'>): Promise<Step> {
  const open = (await readJson(openFile)) as Record<string, unknown>;
  checkOpen(state, open);
  const round = roundDirectory(state.plan_dir), left = await mergesNotRun(state);
  let n = 1;
  while (existsSync(join(round, `${BOOKING_PREFIX}${n}`))) n++;
  for (const dir of left) { await mkdir(join(round, `${BOOKING_PREFIX}${n}`), { recursive: true }); await rename(dir, join(round, `${BOOKING_PREFIX}${n}`, basename(dir))); }
  for (const reads of [state.device_reads, state.host_reads]) if (reads) reads.booking = to.booking;
  await g.save?.();
  await recordReleased(stateFile, [String(open.booking)]);
  // What was installed for the booking before is none of this one's. The tool that opens a run finds the install run of a booking itself where there is one alone.
  const { booking_acquired: _own, install_run: installed, install_job: _job, ...rest } = open;
  await replaceFile(openFile, JSON.stringify({ ...rest, booking: to.booking, ...(to.bookingAcquired ? { booking_acquired: true } : {}), ...(to.installRun === undefined || to.installRun === installed ? {} : { install_run: to.installRun }), plan_booking: open.plan_booking ?? open.booking }, null, 2) + '\n');
  return { ...summary(state, []), ...brought('rebooked') };
}

/** `meanwhile`: one batch goes to the devices while others are still written, and the plans that are ready now are collected. */
export async function collect(state: PipelineState, out: string, meanwhile = false): Promise<{ copied: number; stopped: Array<{ autoid: string; reason: string }>; not_done: string[]; reviewed?: Array<{ autoid: string; notes: string[] }>; excluded?: Array<{ autoid: string; reason: string }> }> {
  const notDone = meanwhile ? [] : state.cases.filter((c) => c.stage !== 'ready' && c.stage !== 'stopped' && c.stage !== 'excluded').map((c) => c.k);
  if (notDone.length) throw new CallFailure('invalid_parameters', `还有 ${notDone.length} 条没有做完（${notDone.join('、')}）；等它们结束再收集`, '等待所有条目走完流水线后重试');
  await mkdir(out, { recursive: true });
  let copied = 0;
  for (const c of state.cases.filter((row) => row.stage === 'ready' && inRun(row))) {
    const kept = join('cases', c.k, 'ready', `${c.plan.index}.json`), from = existsSync(kept) ? kept : join('cases', c.k, 'plan', `${c.plan.index}.json`);
    if (c.ready_sha256 && (await sha256File(from)) !== c.ready_sha256) throw ofKind({ kind: 'folder_changed', what: 'plan', k: c.k }, new CallFailure('invalid_parameters', `${c.k} 就绪时留下的自动化用例 ${from} 被改过（摘要对不上）`, '保留原运行和自动化用例'));
    await copyFile(from, join(out, `${c.plan.index}.json`), 1 ); copied++;
  }
  const reviewed = state.cases.filter((c) => c.stage !== 'excluded' && c.review?.length).map((c) => ({ autoid: c.autoid, notes: c.review! }));
  const excluded = state.cases.filter((c) => c.stage === 'excluded' && !c.next_round).map((c) => ({ autoid: c.autoid, reason: c.excluded ?? '' }));
  return { copied, stopped: state.cases.filter((c) => c.stage === 'stopped').map((c) => ({ autoid: c.autoid, reason: c.stopped ?? '' })), not_done: [], ...(reviewed.length ? { reviewed } : {}), ...(excluded.length ? { excluded } : {}) };
}

const HOSTS_LEFT_WAIT_MS = 60_000;
/** What was found is kept for the analysts of the round: the processes of the plan run the round is at, each once. */
async function keepLeft(state: PipelineState, left: readonly LeftProcess[]): Promise<void> {
  const file = join(workRoot(state), HOST_READS_DIRECTORY, HOSTS_LEFT_FILE), kept = await readJson(file).catch(() => null), before = isRecord(kept) && kept.plan_run === state.plan_run && Array.isArray(kept.left) ? kept.left.filter(isRecord) : [];
  await mkdir(dirname(file), { recursive: true });
  await replaceFile(file, JSON.stringify({ schema: 'hosts-left@1', plan_run: state.plan_run, left: [...before.filter((one) => !left.some((now) => now.host === one.host && now.pid === one.pid)), ...left] }, null, 2) + '\n');
}
/**
 * What plans of this compile that have run left on the test hosts (functions/host-left.ts), looked at before a batch is sent. Only the hosts those plans ran something on are read, one line on each. It
 * changes nothing of the round: a host that cannot be read is named, and a failure of the reading is no failure of the compile.
 */
export async function hostsLeft(state: PipelineState, read: (host: string) => Promise<{ text: string } | { why: string }>): Promise<{ left: LeftProcess[]; unread: string[] }> {
  const profile = await readJson(join(state.plan_dir, 'sources', 'profile.json')).catch(() => null), hosts = isRecord(profile) && Array.isArray(profile.hosts) ? profile.hosts.filter(isRecord) : [];
  const onHost = isRecord(profile) && Array.isArray(profile.allowed) ? hostShellOf({ allowed: profile.allowed.filter(isRecord) as never }) : () => false, idOf = new Map(state.cases.map((c) => [c.plan.item, c.autoid]));
  const files = new Map<string, HostFile[]>();
  for (const round of roundDirectories(state)) {
    if (await latestReturns(round) === null) continue;
    for (const name of (await readdir(round).catch(() => [] as string[])).filter((one) => one.startsWith(PLANS_PREFIX))) for (const file of (await readdir(join(round, name)).catch(() => [] as string[])).filter((one) => one.endsWith('.json'))) {
      const plan = await readJson(join(round, name, file)).catch(() => null), autoid = isRecord(plan) ? idOf.get(String(plan.item)) : undefined;
      if (autoid !== undefined) for (const one of filesOnHosts(plan, autoid, onHost)) { const host = hosts.find((row) => row.object === one.object && row.method === one.method)?.device; if (typeof host === 'string' && host) files.set(host, [...(files.get(host) ?? []), one]); }
    }
  }
  const left: LeftProcess[] = [], unread: string[] = [];
  await Promise.all([...files].map(async ([host, named]) => { const got = await read(host).catch((error: unknown) => ({ why: error instanceof Error ? error.message : String(error) })); if ('text' in got) left.push(...leftOnHost(host, got.text, named)); else unread.push(`${host}：${got.why}`); }));
  return { left: left.sort((a, b) => a.host.localeCompare(b.host) || Number(a.pid) - Number(b.pid)), unread: unread.sort() };
}

/** Why the launches of the compile that did not come to an end stopped, a line for each: what people were told, and what the tool or the client said. For whoever is given the work folder. */
export const STOPS_FILE = 'compile-stops.jsonl';
/**
 * Sets the compile of this work folder aside: its open record, its state with the checkpoint, its two downloaded runs and the directories of its pipeline and of its rounds move
 * into the next previous-compile-<n>. Nothing is deleted and nothing the compile did not write is moved, so the folder holds what it held before the compile was opened, and the
 * deliveries made in it, whose paths the user was given; the next launch opens a compile as in a folder that never held one.
 * What moves is written down first (functions/previous-compiles.ts), and the open record moves last: a set-aside that was cut is finished by that list, whichever launch meets it. Without it the
 * next launch opened new runs and went on in the old state.
 */
export async function setAside(input: { state: string; open: string; recomposeDir: string; planDir: string; /** The user wants to begin anew. */ anew?: boolean }): Promise<{ schema: 'compile-set-aside@1'; into: string | null; moved: string[] }> {
  const kept = await previousCompiles();
  let one = kept.find((compile) => !compile.moved);
  if (one === undefined) {
    const names = (await compileNames(input)).filter((name) => existsSync(name));
    if (!names.length) return { schema: 'compile-set-aside@1', into: null, moved: [] };
    let n = 1;
    while (existsSync(`${SET_ASIDE_PREFIX}${n}`) || kept.some(({ into }) => into === `${SET_ASIDE_PREFIX}${n}`)) n++;
    one = { into: `${SET_ASIDE_PREFIX}${n}`, at: new Date().toISOString(), names, moved: false, ...(input.anew ? { anew: true as const } : {}), ...(await runsOfCompile([input.open, batchRunsPath(input.open), input.state], names.filter((name) => name === SCOPES || roundName(name)))) };
    kept.push(one);
    // What this compile has released it can have taken from the one before.
    const checkpoint = await readJson(join(dirname(input.state), CHECKPOINT_FILE)).catch(() => null), released = isRecord(checkpoint) && Array.isArray(checkpoint.released_bookings) ? checkpoint.released_bookings : [];
    for (const booking of kept.flatMap((compile) => compile.bookings)) if (released.includes(booking.run)) booking.released = true;
    await keepPrevious(kept);
  } else {
    // The list comes from a file of the work folder: what is moved by it is looked at as it was when it was made.
    const numbered = one.into.startsWith(SET_ASIDE_PREFIX) && /^[1-9][0-9]*$/.test(one.into.slice(SET_ASIDE_PREFIX.length));
    if (!numbered) throw ofKind({ kind: 'folder_changed' }, new CallFailure('invalid_parameters', `previous-compiles.json 里的 ${String(one.into).slice(0, 80)} 不是收起编译的目录`, '放回原来的 previous-compiles.json'));
    one.names = inWorkFolder(one.names, '放回原来的 previous-compiles.json', { kind: 'folder_changed' });
  }
  await mkdir(one.into, { recursive: true });
  // The words of the user stay, and what they were for this compile is kept with it.
  if (existsSync('scope.md') && !existsSync(join(one.into, 'scope.md'))) await copyFile('scope.md', join(one.into, 'scope.md'));
  const moved = await moveAside(one);
  one.moved = true;
  await keepPrevious(kept);
  return { schema: 'compile-set-aside@1', into: one.into, moved };
}
const roundName = (name: string): boolean => ROUND_PREFIXES.some((prefix) => name.startsWith(prefix) && /^[1-9][0-9]*(-b[1-9][0-9]*)?$/.test(name.slice(prefix.length)));
/** What a compile has in the work folder, in the order in which it is set aside. */
async function compileNames(input: { state: string; open: string; recomposeDir: string; planDir: string }): Promise<string[]> {
  const state = await readJson(input.state).catch(() => null);
  // After a renewal on a new recomposition run the records are in the folder of that round, which moves with the rounds; the ones before it lie where the compile began.
  const first = isRecord(state) && Array.isArray(state.recompose_history) && isRecord(state.recompose_history[0]) ? state.recompose_history[0].records : isRecord(state) ? state.records_dir : undefined;
  const records = typeof first === 'string' && first ? first : 'records';
  const rounds = (await readdir('.')).filter(roundName);
  // What a compile of several batches keeps for the batches that have runs of their own: their register beside the open record, and the records handed in to each.
  const beside = dirname(records), submitted = `${basename(records)}-submit-b`;
  const batchSubmits = (await readdir(beside).catch(() => [] as string[])).filter((name) => name.startsWith(submitted) && /^[1-9][0-9]*$/.test(name.slice(submitted.length))).map((name) => join(beside, name));
  // A compile cut into scopes keeps every scope after the first in compile-scopes/. Its first delivery and final directory must
  // move with that index to preserve its relative references. Deliveries from other launches stay where they were made.
  const schedule = existsSync(SCOPES) ? await readSchedule(input.open) : null;
  const firstDelivery = schedule?.scopes[0]?.delivery, runs = [input.recomposeDir, input.planDir];
  // Archive the retired retry records along with older compile folders; they do not drive the current workflow.
  const named = [SEARCH_DIRECTORY, 'agent-ends.json', 'agent-hook.json', 'agent-return-claims', ...(schedule !== null ? [SCOPES, FINAL_DELIVERY, ...(typeof firstDelivery === 'string' ? [firstDelivery] : [])] : []), records, `${records}-submit`, ...batchSubmits, `${records}-accepted`, ...COMPILE_DIRECTORIES, ...rounds,
    join(dirname(input.state), STOPS_FILE), batchRunsPath(input.open), ...runs.map((name) => `${name.replace(/\/+$/, '')}.part`), ...runs, join(dirname(input.state), CHECKPOINT_FILE), input.state, input.open];
  return inWorkFolder(named, '--state、--open、--recompose-run 和 --plan-run 写工作目录里的相对路径');
}
/** The names of what is moved, each in its plain form, and none of them outside the work folder. */
function inWorkFolder(names: readonly string[], next: string, kind?: Failure): string[] {
  const named = names.map((name) => normalize(name).replace(/\/+$/, '')), outside = named.find((name) => isAbsolute(name) || name === '.' || name.split(/[\\/]/)[0] === '..');
  if (outside !== undefined) { const error = new CallFailure('invalid_parameters', `${outside} 不在工作目录里`, next); throw kind === undefined ? error : ofKind(kind, error); }
  return [...new Set(named)];
}
/** What a launch has to know of the compiles set aside in this folder. `cut`: one of them has not wholly moved, or an earlier version of the workflow left files of one behind: no compile has a round, a state or a downloaded run without its open record. */
async function previousNow(root: { state: string; open: string; recomposeDir: string; planDir: string }): Promise<{ cut?: true; anew?: true; open?: number; jobs?: true } | undefined> {
  const kept = await previousCompiles(), last = kept.at(-1), open = kept.filter((one) => runsOpen(one).length).length;
  const cut = kept.some((one) => !one.moved) || !existsSync(root.open) && ([root.state, join(root.recomposeDir, 'run.json'), join(root.planDir, 'run.json')].some((name) => existsSync(name)) || (await readdir('.')).some(roundName));
  const jobs = kept.some((one) => one.moved && !one.jobs_over && one.plan_runs.length + one.merge_runs.length);
  return cut || last?.anew || open || jobs ? { ...(cut ? { cut: true as const } : {}), ...(last?.anew ? { anew: true as const } : {}), ...(open ? { open } : {}), ...(jobs ? { jobs: true as const } : {}) } : undefined;
}
/** A run counts as under way at the Hub for a day from its opening at most, and keeps the packs it uses from being published until then. One that was opened under a booking is over with that; a recomposition run stands under none. */
const RUN_COUNTS_MS = 24 * 3_600_000;
const runsOpen = (one: PreviousCompile, at = Date.now()): string[] => {
  const held = !one.bookings.length || one.bookings.some(({ released }) => !released);
  return [...one.recompose_runs, ...(held ? [...one.plan_runs, ...one.merge_runs] : [])].filter((run) => !one.ended?.includes(run) && !(at - (openedAt(run) || Date.parse(one.at)) > RUN_COUNTS_MS));
};
/**
 * Ends the runs of the compiles that were set aside. A member can end no run at the Hub, and one that has a successor is over there: so a run of test-bed that only gives the facts of the environment is opened behind each.
 * No run of the new compile can stand there: its records and plans would be held against those of the old one. A run whose workbook is on the devices is left for the next launch, and so is one that the Hub did not let go.
 */
export async function endPrevious(input: { hub: string; token: string }, deps: { call?: CallTool; retry?: RetryControl } = {}): Promise<{ schema: 'previous-ended@1'; ended: number; left: Array<{ run: string; reason: string }> }> {
  const origin = parseHubOrigin(input.hub), kept = await previousCompiles(), left: Array<{ run: string; reason: string }> = [], start = startRunKeyed(deps.call ?? hubTools(origin, input.token, 60_000));
  let ended = 0;
  for (const one of kept) {
    const open = runsOpen(one), busy = new Set((await jobsOfRuns({ origin, token: input.token }, new Set(one.merge_runs.filter((run) => open.includes(run))), new Set(), deps.retry)).active.map(({ run }) => run));
    for (const run of open) {
      if (busy.has(run)) { left.push({ run, reason: 'its workbook is on the devices' }); continue; }
      try {
        const followed = parseSuccessors(JSON.parse(new TextDecoder('utf-8').decode(await getRetrying(`${origin}/run-export/${encodeURIComponent(run)}/successors`, input.token, deps.retry))), run);
        if (!followed.length) {
          const answer = await start({ pack: 'test-bed', inputs: { inventory: { external: one.inventory ?? DEFAULT_DOCS.inventory } }, predecessor: run, client_key: `end-${run}`, parameters: { action: 'facts' } });
          if (answer.failed) { left.push({ run, reason: refusalWords(answer).slice(0, 300) }); continue; }
          ended++;
        }
        one.ended = [...(one.ended ?? []), run];
      } catch (error) { left.push({ run, reason: (error instanceof Error ? error.message : String(error)).slice(0, 300) }); }
    }
  }
  if (kept.length) { await ownLaunch(); await keepPrevious(kept); }
  return { schema: 'previous-ended@1', ended, left };
}
/** A workbook that was handed in has no job at the Hub while it is checked there: six minutes for 138 cases on 2026-12-24. */
const HANDED_IN_MS = 15 * 60_000;
/** The jobs of the compiles that were set aside, and only looked at: nothing is handed in for them. With `waitMs` the answer comes when none is at work any more, or when that time is over. */
export async function previousJobs(input: { hub: string; token: string; waitMs?: number }, deps: { retry?: RetryControl; pause?: (ms: number) => Promise<void> } = {}): Promise<{ schema: 'previous-jobs@1'; active: number; lost: number; unknown?: true; /** One was at work when it was asked first. */ waited?: true }> {
  const origin = parseHubOrigin(input.hub), until = Date.now() + (input.waitMs ?? 0), pause = deps.pause ?? ((ms: number) => new Promise<void>((done) => { setTimeout(done, ms); }));
  for (let waited = false;; waited = true) {
    const kept = await previousCompiles(), found: RemoteJobs[] = [];
    let changed = false;
    for (const one of kept) {
      if (one.jobs_over) continue;
      const jobs = await jobsOfRuns({ origin, token: input.token }, new Set(one.merge_runs), new Set(one.plan_runs), deps.retry);
      found.push(jobs);
      if (!jobs.active.length && !jobs.lost.length && !jobs.unknown && Date.now() - Date.parse(one.at) > HANDED_IN_MS) { one.jobs_over = true; changed = true; }
    }
    if (changed) { await ownLaunch(); await keepPrevious(kept); }
    const active = found.reduce((sum, jobs) => sum + jobs.active.length, 0), left = until - Date.now();
    if (!active || left <= 0) return { schema: 'previous-jobs@1', active, lost: found.reduce((sum, jobs) => sum + jobs.lost.length, 0), ...(found.some((jobs) => jobs.unknown) ? { unknown: true as const } : {}), ...(waited ? { waited: true as const } : {}) };
    await pause(Math.min(20_000, left));
  }
}

/** What a launch is told of the compile that the folder has, for the user (compile-flow.js): when something was last written of it, how far it is, and the titles of the specifications it is bound to. */
export interface LastCompile { at?: string; far?: HowFar; bound: string[] }
export async function lastCompile(paths: { state: string; open: string }): Promise<LastCompile> {
  // A stop by the user, and a client that was closed, leave no line in compile-stops.jsonl: the files that every step writes have the time.
  const times = await Promise.all([paths.state, join(dirname(paths.state), CHECKPOINT_FILE), join(dirname(paths.state), STOPS_FILE), paths.open].map((path) => lstat(path).then((one) => one.mtimeMs, () => 0)));
  const at = Math.max(...times), far = await farOf(await readJson(paths.state).catch(() => null));
  // The files of one part of a compile that an earlier version cut into parts say nothing of the others.
  return { ...(at > 0 ? { at: localMinute(new Date(at)) } : {}), ...(far && !existsSync(INDEX) ? { far } : {}), bound: boundSpecifications(await readJson(paths.open).catch(() => null)).map((one) => titleOf(pathOfExternal(one))) };
}

/** The slots that hold the documents of the devices. A member is told of these under the booking alone (newerDocumentsOf): of a named document the Hub answers only to a run. */
const BED_SLOTS: ReadonlySet<string> = new Set([...DOCUMENT_SLOTS, 'inventory']);
/** `documents`: revisions of the rules of the executor and of the configuration of the environment that are newer than those the round is bound to. They change nothing of what is finished, and are taken up when something is to be done under them. */
export interface CompileInputs { schema: 'compile-inputs@1'; changed: Array<{ run: string; what: string }>; unknown: Array<{ run: string; what: string; reason?: string }>; documents?: NewerDocument[]; /** What people are told beside this, a line each. */ notes?: string[] }
/**
 * Which runs a launch asks the Hub about, and what of each counts. A compile's own runs are the recomposition run and the plan run its state is at: all that
 * they sealed counts. A compile cut into scopes passes the runs of the scope that is next the same way, and asks about those of its first scope when that is
 * delivered: the mind map and the specification the later scopes follow, and the build on the devices. For those everything but the workflow pack counts, since
 * a pack published since is the business of the scope that is at work (decision 261). The plan run of every delivered scope is read for access alone: the
 * final step reads them all.
 */
export function inputRuns(input: { open: unknown; state: unknown; index?: Schedule }): { asked: Array<{ run: string; pack: boolean }>; delivered: string[] } {
  const { open, state, index } = input, asked = new Map<string, boolean>();
  const add = (run: unknown, pack: boolean): void => { if (typeof run === 'string' && RUN_ID.test(run)) asked.set(run, pack || asked.get(run) === true); };
  // Once every scope is recorded even the last one is no longer active. Renewing just that plan would orphan its new run.
  // A compile that has taken its records to another recomposition run is on that one: the first run sealed what has changed since, and would say so at every launch.
  add(index === undefined && isRecord(state) && typeof state.recompose_run === 'string' ? state.recompose_run : isRecord(open) ? open.recompose_run : null, !index?.complete);
  add(isRecord(state) ? state.plan_run : isRecord(open) ? open.plan_run : null, !index?.complete);
  const delivered: string[] = [];
  if (index !== undefined) {
    const first = index.scopes[0]!;
    if (first.delivery !== undefined) { add(first.recompose_run, false); add(first.plan_run, false); }
    for (const row of index.scopes) if (typeof row.delivery === 'string' && row.plan_run !== undefined && !delivered.includes(row.plan_run)) delivered.push(row.plan_run);
  }
  return { asked: [...asked].map(([run, pack]) => ({ run, pack })), delivered };
}
/**
 * Whether the runs of this folder's compile would seal the same inputs if they were opened now (decision 232). The Hub answers for each run
 * (/run-export/<run>/inputs); what counts for a compile is decided here: its workflow pack, its knowledge (one that is being read again has
 * changed originals), and every source but the documents of the devices, which are told apart (`documents`). What the Hub cannot tell, or a Hub that has no such answer, is unknown, not changed.
 * `openPath` and `statePath` are those of the work folder (scope 1); a compile cut into scopes answers for the scope that is next (inputRuns), and when
 * nothing has changed reads every delivered scope's plan run once more, so that a run the final step could not read is found now and not at the end.
 */
export async function compileInputs(input: { statePath: string; openPath: string; hub: string; token: string }, retry?: RetryControl): Promise<CompileInputs> {
  const root = await readJson(input.openPath).catch(() => null);
  const index = isRecord(root) && isRecord(root.selection) ? await readSchedule(input.openPath) : null;
  if (index !== null) await scopeSummary(index);
  const here = index === null ? { open: input.openPath, state: input.statePath } : scopePaths(index, { open: input.openPath, state: input.statePath, planDir: '', recomposeDir: '' });
  const open = await readJson(here.open).catch(() => null), state = await readJson(here.state).catch(() => null);
  const { asked, delivered } = inputRuns({ open, state, ...(index === null ? {} : { index }) });
  const origin = parseHubOrigin(input.hub), out: CompileInputs = { schema: 'compile-inputs@1', changed: [], unknown: [] };
  const bed = isRecord(state) && typeof state.plan_dir === 'string' ? await bedOf(state.plan_dir) : null, underTest = bed?.name === undefined ? [] : bed.devices.filter((row) => row.type === 'load-balancer').map((row) => `${bed.name}/${row.name}`);
  for (const { run, pack } of asked) {
    let answer: unknown;
    try { answer = JSON.parse(new TextDecoder('utf-8').decode(await getRetrying(`${origin}/run-export/${encodeURIComponent(run)}/inputs`, input.token, retry))); }
    catch (error) { out.unknown.push({ run, what: 'hub', reason: (error instanceof Error ? error.message : String(error)).split('\n')[0]!.slice(0, 200) }); continue; }
    if (!isRecord(answer) || answer.schema !== 'run-inputs@1' || answer.run !== run) { out.unknown.push({ run, what: 'hub', reason: 'Hub 的答复不是这个运行的 run-inputs@1' }); continue; }
    const tell = (what: string, row: unknown): void => {
      if (!isRecord(row)) return;
      if (row.changed === true || row.pending === true) out.changed.push({ run, what });
      else if (row.changed !== false) out.unknown.push({ run, what, ...(typeof row.reason === 'string' ? { reason: row.reason.slice(0, 200) } : {}) });
    };
    if (pack) tell('pack', answer.pack);
    tell('knowledge', answer.knowledge);
    // A compile is written for the build of the devices under test. A test host names none, so of a booking with hosts the Hub can never say that its devices are the same as they were: where it has read every device under test and none
    // has another build, they are.
    const { devices } = answer, now = isRecord(devices) && Array.isArray(devices.now) ? devices.now.filter(isRecord) : [], said = unreadOf(answer);
    if (isRecord(devices) && devices.changed === null && underTest.length && underTest.every((label) => now.some((row) => row.label === label && typeof row.build === 'string' && row.build.trim()))) { if (said !== undefined) out.notes = [hostsUnread(said)]; }
    else tell('devices', devices);
    for (const source of Array.isArray(answer.sources) ? answer.sources : []) if (isRecord(source) && typeof source.slot === 'string' && !BED_SLOTS.has(source.slot)) tell(`source:${source.slot}`, source);
  }
  // Until 3.44.1 a compile kept the revisions it was opened with for good: on 2026-12-25 one was stopped, three facts were added to the rules of its executor, and the writer that was sent at the next start was not told them.
  const round = index === null && isRecord(state) && Array.isArray(state.cases) ? await readJson(openFileOf(state as unknown as PipelineState)).catch(() => null) : null;
  if (!out.changed.length && isRecord(round) && typeof round.booking === 'string') {
    const documents = await newerDocumentsOf({ hub: input.hub, bearer: input.token, open: round }).catch(() => []);
    if (documents.length) out.documents = documents;
  }
  // Whatever of this fails is the Hub's own error, said as it is: the compile cannot be assembled without these runs.
  if (!out.changed.length) for (const run of delivered) await getRetrying(`${origin}/run-export/${encodeURIComponent(run)}/run`, input.token, retry);
  return out;
}

/** A refusal of the failure analysis' conclusion: the analysing model reads it in English, so it carries its own text beside the registered category. */
class NoteValidationError extends ExitFailure {
  readonly english: string;
  constructor(fact: string, nextAction: string, exitCode: SysExitCode = SYSEXITS.EX_DATAERR) {
    super('invalid_parameters', fact, nextAction, { exitCode });
    this.english = `Invalid parameters: ${fact}${nextAction ? ` Next: ${nextAction}` : ''}`;
  }
}

/** What the program holds a conclusion against: the case as its author wrote it, the entries the plan run locked and the specifications bound to the compile. What cannot be read here is left to the delivery. */
async function noteSources(input: { autoid: string; item?: string; run?: string }): Promise<Pick<NoteSources, 'authored' | 'statements' | 'commandsOf'>> {
  const item = input.item === undefined ? null : await readJson(input.item).catch(() => null), original = isRecord(item) && isRecord(item.fields) && String(item.fields.autoid) === input.autoid ? planOriginal(item) : null;
  const planDir = input.run, specification = async (reference: string): Promise<string | null> => (await specificationsOf('.', planDir!)).find((one) => one.reference === reference)?.text ?? null;
  return {
    ...(original ? { authored: { all: authoredWords(original), expected: original.lines.flatMap((line) => line.expected) } } : {}),
    ...(planDir === undefined ? {} : { statements: async (reference: string) => {
      if (quotesSpecification(reference)) { const text = await specification(reference); return new Map(text === null ? [] : [[reference, text]]); }
      try {
        const run = await readJson(join(planDir, 'run.json')) as { run?: unknown };
        return lockedStatements(await readFile(join(planDir, 'knowledge', 'nodes.jsonl')), String(run.run), new Set([reference])).statements;
      } catch { return null; }
    }, commandsOf: async (reference: string, passage: string) => {
      if (quotesSpecification(reference)) {
        const text = await specification(reference), knowledge = await readKnowledge(planDir).catch(() => null);
        return text === null || knowledge === null ? null : commandsDescribedAt(text, passage, knowledge);
      }
      const at = /^tree:[0-9a-f]{64}(\/[^@]*)@/.exec(reference)?.[1], path = at === undefined ? null : canonicalPath(at);
      if (path === null || path.startsWith('/commands/')) return path === null ? null : [path];
      const knowledge = await readKnowledge(planDir).catch(() => null), own = knowledge?.nodes.get(path)?.entries.find((entry) => entry.reference === reference)?.parameter?.commands;
      // The heading an entry stands under is a guess: 78 paragraphs on one command were filed under another.
      return own === undefined ? null : own.flatMap((command) => commandPath(knowledge!, command) ?? []);
    } }),
  };
}

/**
 * What an analysis cites by a reference as its task and the files of the manual have it, with the digests cut short, by the whole one, which the report looks up. The line above a passage is often handed back with it, as with whole
 * references (conflictReference in attribution/core.ts): where the words hold one short reference, that is the one. One that fits no entry, or more than one, stays as it is.
 */
async function wholeReference(result: Record<string, unknown>, run: string | undefined): Promise<Record<string, unknown>> {
  const conflict = result.author_conflict, words = isRecord(conflict) && typeof conflict.reference === 'string' ? conflict.reference : '';
  const named = [...new Set(words.match(/tree:[0-9a-f]{12}\/\S+?@[0-9a-f]{12}(?![0-9a-f])/g) ?? words.match(/src:[0-9a-f]{12}(?![0-9a-f])/g) ?? [])], given = named[0];
  if (run === undefined || given === undefined || named.length !== 1) return result;
  const all = given.startsWith('src:') ? (await specificationsOf('.', run)).map((one) => one.reference) : [...(await readKnowledge(run).catch(() => null))?.nodes.values() ?? []].flatMap((node) => node.entries.map((entry) => entry.reference));
  const found = [...new Set(all.filter((reference) => shortReference(reference) === given))];
  return found.length === 1 ? { ...result, author_conflict: { ...conflict as Record<string, unknown>, reference: found[0]! } } : result;
}

/** `own`: the words of the compile's own workings that the parts for people have, by the part (functions/own-words.ts). The note is kept with them; whether other words are asked for is for the flow. */
export async function recordNote(input: { dir: string; autoid: string; index: string; round: number; result: unknown; returns?: string; item?: string; run?: string }): Promise<{ file: string; note: CaseNote; left: string[]; own: Partial<Record<'root_cause' | 'repro', string[]>> }> {
  if (!/^[0-9]{1,4}$/.test(input.index)) throw new NoteValidationError(`Invalid --index "${String(input.index).slice(0, 40)}": expected a 1-4 digit plan index.`, 'Pass the plan index from pipeline state (e.g. 00).', SYSEXITS.EX_USAGE);
  if (!Number.isInteger(input.round) || input.round < 1) throw new NoteValidationError(`Invalid --round "${String(input.round)}": expected an integer >= 1.`, 'Pass the 1-based test execution round.', SYSEXITS.EX_USAGE);
  if (!isRecord(input.result)) throw new NoteValidationError('Conclusion must be a JSON object.', 'Return judged, remedy, and optional cause, root_cause, evidence, attribution, defect_candidate, author_conflict.');
  // Decision 263. The conclusion names its evidence (lines of an excerpt of the task file, or of a device output file of the case) and the program
  // takes the text from the material packet of this analysis, so what is kept is the device's own words. Two fields are not part of the note:
  // the commands the next writing round should be given, and what was read besides the task file; they are kept beside the packet.
  const { commands_to_check: commandsToCheck, read_beyond_packet: readBeyond, ...result } = input.result;
  const packet: unknown = await readFile(join(dirname(input.dir), 'analysis', `${input.index}.packet.json`), 'utf8').then((text) => JSON.parse(text)).catch(() => null);
  const deviceTexts = input.returns === undefined ? undefined : await deviceOutputs(input.returns, input.autoid);
  const { given, left } = await settleNoteParts(await wholeReference(result, input.run), { autoid: input.autoid, packet, noteMax: NOTE_MAX, ...(deviceTexts ? { deviceTexts } : {}), ...(await noteSources(input)) });
  let note: CaseNote;
  try { note = readNotesForModel({ cases: { [input.autoid]: { ...given, round: input.round } } }, [input.autoid]).cases[input.autoid]!; } catch (error) { throw error instanceof AttributionCallError ? new NoteValidationError(error.fact, error.next_action) : error; }
  await mkdir(input.dir, { recursive: true });
  // The hints of an earlier round are not this one's.
  const hints = join(dirname(input.dir), 'analysis', `${input.index}.hints.json`);
  await rm(hints, { force: true });
  if (Array.isArray(commandsToCheck) || Array.isArray(readBeyond) || left.length) {
    await mkdir(dirname(hints), { recursive: true });
    await replaceFile(hints, JSON.stringify({ commands_to_check: Array.isArray(commandsToCheck) ? commandsToCheck.filter((c) => typeof c === 'string') : [], read_beyond_packet: Array.isArray(readBeyond) ? readBeyond.filter((f) => typeof f === 'string') : [], ...(left.length ? { left_out: left } : {}) }, null, 1) + '\n');
  }
  const file = join(input.dir, `${input.index}.json`);
  await replaceFile(file, JSON.stringify({ round: input.round, cases: { [input.autoid]: note } }, null, 2) + '\n');
  const item: unknown = input.item === undefined ? null : await readJson(input.item).catch(() => null), author = isRecord(item) ? wordsOfAuthor(fieldsOf(item)) : [];
  const source = isRecord(packet) && isRecord(packet.plan) && isRecord(packet.plan.source) ? packet.plan.source.file : undefined, plan: unknown = typeof source === 'string' ? await readJson(source).catch(() => null) : null;
  return { file, note, left, own: Object.fromEntries(Object.entries({ root_cause: note.root_cause, repro: note.defect_candidate?.repro }).flatMap(([part, text]) => { const has = [...ownWordsOf(text ?? '', author, part), ...planIdsIn(text ?? '', plan, author)]; return has.length ? [[part, has]] : []; })) };
}

/** The steps of the flow that a stop names. Before a compile is opened, and between two of them, it says where the compile stands. */
const STOP_STEPS: ReadonlySet<unknown> = new Set(['open_compile', 'download_and_init', 'set_aside', 'renew', 'rebook', 'write_cases', 'hear_returns', 'reopen_stopped', 'reopen_refused', 'reopen_waiting', 'merge_step', 'take_apart', 'run_whole', 'wait_returns', 'residue_check', 'handle_unsent', 'relaunch_resubmit', 'analyze_and_rework', 'deliver']);

export interface ActiveRemoteJob { run: string; job: string; items: string[] }
type BookingJson = { run: string; state: Settled['state']; asked?: boolean; reason?: string };
const bookingFacts = (settled: Settled): BookingJson => ({ run: settled.run, state: settled.state, ...('asked' in settled ? { asked: settled.asked } : {}), ...('reason' in settled && settled.reason ? { reason: settled.reason } : {}) });
const bookingsJson = (outcomes: readonly SettledBooking[]): Array<BookingJson & { role: BookingRole }> => outcomes.map(({ role, settled }) => ({ role, ...bookingFacts(settled) }));
export interface StopCompileResult {
  schema: 'compile-stop@1';
  stopped: true;
  stopped_by_user: true;
  /** The node of the workflow's graph, or where the compile stands: before_opening, opened, writing, written. */
  stopped_at_step: string;
  active_remote_jobs: ActiveRemoteJob[];
  active_remote_jobs_unknown?: true;
  lost_remote_jobs?: number;
  /** True when every booking the stop settled is released now, by the stop or before it. */
  environment_released: boolean;
  /** The booking of this launch (the one it was given when that is another than the compile's own), or the compile's, or none. */
  booking: BookingJson | null;
  /** Every booking the stop settled: the one the compile ran on first, then the one the launch was given when it is another. */
  bookings: Array<BookingJson & { role: BookingRole }>;
  /** What the user reads about the bookings, one sentence each, without run numbers. */
  lines: string[];
  /** Where the compile has cases by now. */
  far?: HowFar;
}
/** How a launch that ends without a delivery closes: the compile opened and found nothing to deliver, or it never opened at all. */
export type SettleEnd = 'nothing_delivered' | 'not_opened';
export interface SettleCompileResult {
  schema: 'compile-settle@1';
  end: SettleEnd;
  active_remote_jobs: ActiveRemoteJob[];
  active_remote_jobs_unknown?: true;
  lost_remote_jobs?: number;
  environment_released: boolean;
  booking: BookingJson | null;
  bookings: Array<BookingJson & { role: BookingRole }>;
  /** What the user reads about the bookings, one sentence each, without run numbers. */
  lines: string[];
}
interface Closing { origin: string; state: PipelineState | null; openRecord: unknown; existingCp: unknown }
interface ClosingInput { statePath: string; hub: string; openPath?: string; runs?: string[]; keepBooking?: boolean; releaseBooking?: boolean; booking?: GivenBooking; token: string }
interface ClosingDeps { retry?: RetryControl; release?: (run: string, inventory: string) => Promise<Settled> }

async function readClosing(input: ClosingInput): Promise<Closing> {
  const origin = parseHubOrigin(input.hub);
  const state = existsSync(input.statePath) ? withWidth((await readJson(input.statePath)) as PipelineState) : null;
  const openFile = input.openPath ?? state?.open ?? 'open-compile.json';
  const openRecord = existsSync(openFile) ? await readJson(openFile).catch(() => null) : null;
  const cpPath = join(dirname(input.statePath), CHECKPOINT_FILE);
  const existingCp = existsSync(cpPath) ? await readJson(cpPath).catch(() => null) : null;
  return { origin, state, openRecord, existingCp };
}

/** `lost`: the jobs of which the Hub does not know what they came to; nobody can say that the devices are done with them. `unknown`: whether the Hub could not be asked about a run. */
interface RemoteJobs { active: ActiveRemoteJob[]; lost: ActiveRemoteJob[]; unknown: boolean }
/** The device jobs of the compile that have not ended, from the merge runs it kept and the ones the Hub names as successors of its plan runs. */
async function remoteJobsOf(input: ClosingInput, { origin, state, openRecord }: Closing, retry?: RetryControl): Promise<RemoteJobs> {
  const mergeRuns = new Set<string>(input.runs ?? []);
  for (const r of mergeRuns) {
    if (!RUN_ID.test(r)) throw new ExitFailure('invalid_parameters', `--runs 里的 ${r} 不是运行编号`, '只传有效的 merge run 编号后重试', { exitCode: SYSEXITS.EX_USAGE });
  }
  const roundDirs = state ? roundDirectories(state) : [dirname(input.statePath)];
  for (const dir of roundDirs) {
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      if (!name.startsWith('merge-')) continue;
      for (const file of ['open-merge.json', 'merge-state.json']) {
        const doc = await readJson(join(dir, name, file)).catch(() => null);
        if (isRecord(doc) && typeof doc.merge_run === 'string' && RUN_ID.test(doc.merge_run)) mergeRuns.add(doc.merge_run);
      }
    }
  }

  const planRuns = new Set<string>();
  for (const row of state?.plan_history ?? []) if (typeof row.run === 'string' && RUN_ID.test(row.run)) planRuns.add(row.run);
  if (typeof state?.plan_run === 'string' && RUN_ID.test(state.plan_run)) planRuns.add(state.plan_run);
  if (isRecord(openRecord) && typeof openRecord.plan_run === 'string' && RUN_ID.test(openRecord.plan_run)) planRuns.add(openRecord.plan_run);

  // A test execution of a compile that was set aside is still one on the devices of this booking.
  for (const one of await previousCompiles(dirname(input.statePath))) if (!one.jobs_over) { one.merge_runs.forEach((run) => mergeRuns.add(run)); one.plan_runs.forEach((run) => planRuns.add(run)); }
  return jobsOfRuns({ origin, token: input.token }, mergeRuns, planRuns, retry);
}
async function jobsOfRuns({ origin, token }: { origin: string; token: string }, mergeRuns: Set<string>, planRuns: ReadonlySet<string>, retry?: RetryControl): Promise<RemoteJobs> {
  let unknown = false;
  for (const planRun of planRuns) {
    try {
      const raw = JSON.parse(new TextDecoder('utf-8').decode(await getRetrying(`${origin}/run-export/${encodeURIComponent(planRun)}/successors`, token, retry)));
      for (const succ of parseSuccessors(raw, planRun)) {
        if (succ.pack.split('@')[0] === 'case-compile' && Array.isArray(succ.sources) && succ.sources.some((s) => isRecord(s) && s.slot === 'workbook')) {
          mergeRuns.add(succ.run);
        }
      }
    } catch {
      unknown = true;
    }
  }

  const active: ActiveRemoteJob[] = [], lost: ActiveRemoteJob[] = [];
  for (const run of mergeRuns) {
    try {
      const raw = JSON.parse(new TextDecoder('utf-8').decode(await getRetrying(`${origin}/run-export/${encodeURIComponent(run)}/jobs`, token, retry)));
      for (const job of parseRunJobs(raw, run)) {
        const into = job.verification_run !== run ? undefined : job.ended === null ? active : job.ended === 'unknown' || job.frozen ? lost : undefined;
        into?.push({ run, job: job.job, items: [...job.items] });
      }
    } catch {
      unknown = true;
    }
  }
  return { active, lost, unknown };
}

const jobsReason = (jobs: RemoteJobs): string | undefined => (jobs.active.length > 0 ? '设备上还有测试执行没有做完' : jobs.lost.length > 0 ? '有测试执行的结果不明，要管理员在 Hub 上处理' : jobs.unknown ? '没能查清设备上还有没有测试执行在做' : undefined);
/** `lost_remote_jobs`: how many there are whose outcome the Hub does not know. */
const jobsUnknown = (jobs: RemoteJobs): { active_remote_jobs_unknown?: true; lost_remote_jobs?: number } => ({ ...(jobs.unknown || jobs.lost.length > 0 ? { active_remote_jobs_unknown: true as const } : {}), ...(jobs.lost.length > 0 ? { lost_remote_jobs: jobs.lost.length } : {}) });

/**
 * Settles the bookings of the launch by the rules of booking.ts: the one the compile was opened under, the one its round is under and the one this launch was given, each released only
 * when this compile took it itself (or the user asked), none while a device job runs or cannot be told to have ended, none the flow state records as released already.
 */
async function settleBookings(input: ClosingInput, { origin, state, openRecord }: Closing, held: string | undefined, deps: ClosingDeps): Promise<SettledBooking[]> {
  const round = state?.open === undefined ? null : await readJson(state.open).catch(() => null), toSettle = withPrevious(bookingsToSettle(openedBooking(openRecord), input.booking ?? null, openedBooking(round)), await previousCompiles(dirname(input.statePath)));
  let decisions = decide(toSettle, { keep: input.keepBooking === true, release: input.releaseBooking === true }, await releasedBookings(input.statePath));
  if (held !== undefined) decisions = holdAll(decisions, held);
  const release = deps.release ?? ((run: string, inventory: string) => releaseBooking(hubTools(origin, input.token, 60_000), run, inventory));
  return carryOut(decisions, async (run, inventory) => {
    const settled = await release(run, inventory), reason = settled.state === 'not_released' ? await updateUnder(origin, input.token, run, deps.retry) : undefined;
    return reason === undefined ? settled : { run, state: 'kept', asked: false, reason };
  }, inventoryOrDefault);
}
/** Why the Hub does not release a booking under which the environment is being updated, for people. No file of the compile names such a run (tools/update-environment.ts). */
async function updateUnder(origin: string, token: string, booking: string, retry?: RetryControl): Promise<string | undefined> {
  try {
    const seen: unknown = JSON.parse(new TextDecoder('utf-8').decode(await getRetrying(`${origin}/run-export/${encodeURIComponent(booking)}/components`, token, retry))), busy = isRecord(seen) && isRecord(seen.busy) ? seen.busy : {};
    return busy.update !== true ? undefined : busy.lost === true ? '测试环境更新的结果不明，要管理员在 Hub 上处理' : '测试环境的更新还没有做完';
  } catch { return undefined; }
}

const releasedRuns = (outcomes: readonly SettledBooking[]): string[] => outcomes.filter(({ settled }) => settled.state === 'released').map(({ settled }) => settled.run);
const allReleased = (outcomes: readonly SettledBooking[]): boolean => outcomes.length > 0 && outcomes.every(({ settled }) => isReleased(settled));

/** How far the compile of this state is. A stop is no less a stop where the files of the round do not say it. */
const farOf = async (state: unknown): Promise<HowFar | undefined> => (isRecord(state) && Array.isArray(state.cases) && state.cases.length ? howFar(state as unknown as PipelineState, doTheSame).catch(() => undefined) : undefined);

export async function stopCompile(input: ClosingInput, deps: ClosingDeps = {}): Promise<StopCompileResult> {
  const closing = await readClosing(input);
  const { state, openRecord, existingCp } = closing;

  const node = isRecord(existingCp) ? existingCp.node : undefined;
  const stoppedAtStep = STOP_STEPS.has(node) ? String(node) : state ? (state.cases.some((c) => RUNNING.includes(c.stage)) ? 'writing' : 'written') : isRecord(openRecord) ? 'opened' : 'before_opening';

  const jobs = await remoteJobsOf(input, closing, deps.retry);
  const outcomes = await settleBookings(input, closing, jobsReason(jobs), deps);
  const environmentReleased = allReleased(outcomes);

  const last = outcomes.at(-1);
  // The files of one part of a compile that an earlier version cut into parts say nothing of the others.
  const bookingJson = last ? bookingFacts(last.settled) : null, far = existsSync(INDEX) ? null : await farOf(state);
  const result: StopCompileResult = {
    schema: 'compile-stop@1',
    stopped: true,
    stopped_by_user: true,
    stopped_at_step: stoppedAtStep,
    active_remote_jobs: jobs.active,
    ...jobsUnknown(jobs),
    environment_released: environmentReleased,
    booking: bookingJson,
    bookings: bookingsJson(outcomes),
    lines: bookingLines(outcomes),
    ...(far ? { far } : {}),
  };
  if (state || isRecord(openRecord)) {
    await recordReleased(input.statePath, releasedRuns(outcomes), {
      stopped_by_user: true,
      stopped_at_step: stoppedAtStep,
      active_remote_jobs: jobs.active,
      ...jobsUnknown(jobs),
      environment_released: environmentReleased,
      booking: bookingJson,
    });
  }
  return result;
}

/**
 * The end of a launch that delivers nothing, and is not a stop the user asked for. A compile that opened and has no case to deliver is over: the bookings of the
 * launch are settled as a stop settles them, the user's word to keep or release counting. A launch that did not get to open its compile has no runs under its
 * booking and nothing to go on with: the booking this launch took itself is released, and no other (a compile that is open is not over, so none is released then).
 */
export async function settleCompile(input: ClosingInput & { end: SettleEnd }, deps: ClosingDeps = {}): Promise<SettleCompileResult> {
  const closing = await readClosing(input);
  const { state, openRecord } = closing;
  const notOpened = input.end === 'not_opened';
  const jobs = await remoteJobsOf(input, closing, deps.retry);
  const held = notOpened && isRecord(openRecord) ? '编译已经开始，还要继续' : jobsReason(jobs);
  const outcomes = await settleBookings(notOpened ? { ...input, releaseBooking: false } : input, closing, held, deps);
  const environmentReleased = allReleased(outcomes);
  const last = outcomes.at(-1);
  if (state || isRecord(openRecord)) await recordReleased(input.statePath, releasedRuns(outcomes));
  return {
    schema: 'compile-settle@1',
    end: input.end,
    active_remote_jobs: jobs.active,
    ...jobsUnknown(jobs),
    environment_released: environmentReleased,
    booking: last ? bookingFacts(last.settled) : null,
    bookings: bookingsJson(outcomes),
    lines: bookingLines(outcomes),
  };
}

/**
 * The state and the open record a stop is about. A stop is asked with the paths of the work folder; a compile cut into scopes is at its scope that is next, and its
 * jobs, its checkpoint and its booking are that scope's. A scope that is not opened yet has nothing running: the paths of the work folder stand then.
 */
export async function closingPaths(paths: { state: string; open?: string }): Promise<{ state: string; open?: string }> {
  const index = paths.open === undefined ? null : await readSchedule(paths.open);
  if (index === null) return paths;
  const at = scopePaths(index, { open: paths.open!, state: paths.state, planDir: '', recomposeDir: '' });
  return existsSync(at.open) ? { state: at.state, open: at.open } : paths;
}

/** What a launch sees of a compile cut into scopes beside the position of the scope that is next: where that scope is, and how far the compile is. */
export interface ScheduleView { number: number; total: number; state: string; open: string; planDir: string; recomposeDir: string; dir: string; complete: boolean; summary?: Awaited<ReturnType<typeof scopeSummary>>; nothing_delivered?: boolean; final?: unknown }

/**
 * Where the compile of the work folder stands (functions/round-position.ts) given the paths of its first scope, which are the ones a launch always has. A compile cut into
 * scopes (compile-scopes/index.json) is read at the scope that is next, the first without a delivery, with the paths of that scope and the answer of the schedule beside it.
 * What the launch names is compared with what the first launch named (selection.asked), and only once the compile is delivered, the final step recorded: a compile that is
 * not delivered is gone on with whatever the launch names (decision 244).
 */
type LaunchPosition = Awaited<ReturnType<typeof position>> & { schedule?: ScheduleView; launch?: { subject: string; build: string; booking: string; install_run?: string } };
/** The number of a batch as a command line has it. */
/** Whether an option that is only ever yes was given. */
const isJson = (text: string): boolean => { try { JSON.parse(text); return true; } catch { return false; } };
function onlyYes(given: Readonly<Record<string, string | undefined>>, name: string): boolean {
  const value = given[name];
  if (value !== undefined && value !== 'yes') throw new CallFailure('invalid_parameters', `--${name} 收到 ${value.slice(0, 40)}，只能写 yes`, `写 --${name} yes，或不写这个选项`);
  return value === 'yes';
}
function batchNumber(value: string): number {
  if (!/^[1-9][0-9]*$/.test(value)) throw new CallFailure('invalid_parameters', `--batch 收到 ${value.slice(0, 40)}，只能写从 1 开始的整数批号`, '改成这一轮的批号后重试');
  return Number(value);
}

/**
 * The position with the returns that a finished plan which waits for the devices has not been held against yet (hear). They are asked for first: the writers' loop can hold the plans against them at this very moment, and a position that had read the state
 * before it and asked after it would let a batch go out with a plan that has just gone back to a writer.
 */
export async function withUnheard(stateFile: string, read: () => Promise<LaunchPosition>): Promise<LaunchPosition> {
  // What is wrong with a state file the position says.
  const ask = async (): Promise<Awaited<ReturnType<typeof unheard>>> => { const state = await readJson(stateFile).catch(() => null); return isRecord(state) && Array.isArray(state.cases) ? await unheard(state as unknown as PipelineState) : null; };
  // Once more behind the position: a command beside this one can save the state between the two reads, and a case whose audit ended there went out with a plan that nobody had held against the returns.
  const before = await ask(), at = await read(), found = before ?? await ask();
  if (found !== null && at.state !== null) at.state.unheard = found.returns;
  return at;
}
/** What the flow gives an analyst of a failed run beside its task: the log of another run of the compile in which the same plan passed, and whether the executor had other rules in it. */
async function forAnalysts<T extends LaunchPosition>(at: T, stateFile: string): Promise<T> {
  const rows = at.state === null ? [] : [...at.state.returns.rows, ...(at.state.returns.so_far ?? [])].filter((row) => row.failed && row.output && !at.state!.notes.have.includes(row.index));
  if (!rows.length) return at;
  const state = await readJson(stateFile) as PipelineState, passed = passesOfFailedPlans(state);
  for (const row of rows) {
    const c = state.cases.find((one) => one.autoid === row.autoid)!;
    // A plan that failed so again as a finding of it says: the program counts it, and no analysis is asked. Nor is one of a run without a verdict, where the plan runs again as it is (functions/device-defect.ts).
    if (c.again !== undefined && (row.verdict !== 'fail' || await failedAgain(state, c, row.returns))) { row.counted = true; continue; }
    const found = await passed(c, row.returns);
    if (found?.log === undefined) continue;
    row.passed_log = found.log;
    if (await (await otherRulesThan(row.plan_dir ?? state.plan_dir))(dirname(found.passed))) row.passed_other_rules = true;
  }
  return at;
}
/** The runs of the plan of a case that is asked about, the last one that failed behind the others: its task tells that one (tools/task-brief.ts). */
async function runsAsked(state: PipelineState, c: CaseState, work: string): Promise<Run[]> { const runs = (await runsOf(state, c)).filter((run) => run.work === work), last = runs.findLast((run) => !run.passed)!; return [...runs.filter((run) => run !== last), last]; }
export interface PlanFaultAsked { k: string; autoid: string; title: string; prompt: string; schema: typeof PLAN_FAULT_SCHEMA; subagent_type: string }
/**
 * The cases that end with the round that is back as a defect of the device, each with the last question on its plan, as far as nobody has answered it (functions/plan-fault.ts). `notMade` takes those whose task cannot be made, with the reason: such a
 * case ends as one that nobody has read, and stops neither the others nor the compile.
 */
export async function askPlanFaults(state: PipelineState, run: RunTool, notMade: Array<{ k: string; autoid: string; title: string; why: string }> = []): Promise<PlanFaultAsked[]> {
  const ran = await roundBack(state), asked: PlanFaultAsked[] = [];
  for (const [c, { next, count, defect }] of ran === null ? [] : await waysOf(state, await toCount(state, ran))) if (next === 'defect' && defect.not_read) {
    const made = await (async () => {
      const told = (await runsAsked(state, c, count.work)).at(-1)!, planDir = join(told.round, 'plan-run');
      return run('case-compile', 'task-brief.ts', ['--role', 'plan-fault', '--case', c.autoid, '--brief', told.returns, '--out', join(told.round, ANALYSIS_DIRECTORY, `${c.plan.index}.plan-fault.json`), '--task-file', faultTask(c, count), '--run', planDir, '--item', await itemFileIn(planDir, c)]);
    })().catch((error: unknown): ToolRun => ({ code: SYSEXITS.EX_SOFTWARE, stdout: '', stderr: error instanceof Error ? error.message : String(error) }));
    if (made.code !== 0) notMade.push({ k: c.k, autoid: c.autoid, title: c.title, why: words(made).slice(0, NOTE_CHARS) });
    else asked.push({ k: c.k, autoid: c.autoid, title: c.title, prompt: made.stdout.trim(), schema: PLAN_FAULT_SCHEMA, subagent_type: `case-compile:${PLAN_FAULT_READER.agentName}` });
  }
  return asked;
}
const faultTask = (c: CaseState, count: Count): string => join('tasks', PLAN_FAULT_DIRECTORY, `${c.k}-${count.defect.runs}.md`);
/** Keeps the answer on the plan of a case. `step`: the one that it names, where the answer counts. `unfound`: the answer names a fault and nothing that it quotes is found; it is asked for once more, and kept as it is where it was the last one (`last`). */
export async function keepPlanFault(state: PipelineState, k: string, answer: unknown, last = true): Promise<{ k: string; autoid: string; kept: boolean; step?: string; named?: string; unfound?: string }> {
  const c = state.cases.find((one) => one.k === k), count = c && await countOf(state, c, await workNow(c));
  if (!c || !count) throw new CallFailure('invalid_parameters', `--case ${k.slice(0, 40)} ${c ? '没有认为是设备问题的失败分析' : '不在这次编译里'}`, '写 plan-fault 列出的序号');
  const runs = await runsAsked(state, c, count.work), item: unknown = await readJson(await itemFileIn(join(runs.at(-1)!.round, 'plan-run'), c)).catch(() => null);
  const task = await readFile(faultTask(c, count), 'utf8').catch(() => '');
  const kept = await keepFault(c, answer, { runs, outputs: (await Promise.all(runs.map((run) => deviceOutputs(run.returns, c.autoid)))).flat(), shown: runsShown(task), author: isRecord(item) ? wordsOfAuthor(fieldsOf(item)) : [], last });
  if ('unfound' in kept) return { k, autoid: c.autoid, kept: false, unfound: kept.unfound };
  return { k, autoid: c.autoid, kept: true, ...(kept.step === undefined ? {} : { step: kept.step }), ...(kept.named === undefined ? {} : { named: kept.named }) };
}
const wordsOfAuthor = (fields: Record<string, unknown>): string[] => {
  const texts = (value: unknown): string[] => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(texts) : isRecord(value) ? [value.text, value.content, value.expected].flatMap(texts) : []);
  return [fields.title, fields.path, fields.steps, fields.expected, fields.source_atoms].flatMap(texts);
};

export async function positionOf(root: { state: string; open: string; recomposeDir: string; planDir: string; batch?: number; handedIn?: readonly string[]; openedAnew?: readonly string[]; withoutUnsent?: boolean }, asks: { scope?: string; autoid?: string; exclude?: string; spec?: string }): Promise<LaunchPosition> {
  const index = await readSchedule(root.open);
  if (index === null) return forAnalysts(await withUnheard(root.state, () => position({ ...root, asks })), root.state);
  const now = activeScope(index), paths = scopePaths(index, root);
  const first = await readJson(root.open) as { selection?: { asked?: unknown; cases?: string[] }; install_run?: string };
  const empty = now.complete && index.scopes.every(row => row.delivery === null);
  const current = await withUnheard(paths.state, () => position({ ...paths, dir: now.dir, ...(root.batch === undefined ? {} : { batch: root.batch }), ...(root.handedIn === undefined ? {} : { handedIn: root.handedIn }), ...(root.openedAnew === undefined ? {} : { openedAnew: root.openedAnew }), ...(root.withoutUnsent ? { withoutUnsent: true } : {}), ...(index.final || empty ? { asks } : {}), ...(typeof first.selection?.asked === 'string' ? { asked: first.selection.asked, cases: first.selection.cases } : {}) }));
  if (empty && index.final === undefined && !(isRecord(current.checkpoint?.idempotency) && current.checkpoint.idempotency['compile:deliver:nothing'] === 'done')) delete current.opened.other_cases;
  // There may be no open file at the next position yet. A new launch still has to compare its arguments with the original request.
  current.launch = { subject: index.subject, build: index.build, booking: index.booking, ...(first.install_run ? { install_run: first.install_run } : {}) };
  // The first record holds every case of the selection and how it was cut: the position says where the scope is, and the index is where that is read.
  if (current.opened.record !== null) delete current.opened.record.selection;
  current.schedule = { number: now.number, total: now.total, state: paths.state, open: paths.open, planDir: paths.planDir, recomposeDir: paths.recomposeDir, dir: now.dir, complete: now.complete,
    ...(now.complete ? { summary: await scopeSummary(index), nothing_delivered: empty } : {}),
    ...(index.final === undefined ? {} : { final: index.final }) };
  return forAnalysts(current, paths.state);
}

/** By position: a blank line stays a line. */
export async function readStdinLines(): Promise<string[]> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const lines = Buffer.concat(chunks).toString('utf8').split(/\r?\n/).map((l) => l.trim());
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

const NOTE_USAGE = 'pipeline.ts note --dir <dir> --autoid <autoid> --index <index> --round <round> --result <base64> [--returns <returns_dir>] [--item <item_file>] [--run <plan_run_dir>]';

export async function main(argv: string[], readStdin = readStdinLines, run?: RunTool, skillsRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), now: () => number = Date.now, pause: (ms: number) => Promise<void> = (ms) => new Promise((done) => { setTimeout(done, ms); })): Promise<number> {
  const [command, ...rest] = launchOf(argv), tools = run ?? defaultRunner(skillsRoot), starts = run ? undefined : startTool(skillsRoot), notes: string[] = [];
  const serviceState = async (a: Record<string, string>) => {
    const token = hubToken((await readStdin())[0]);
    const state = judgedByModel(withWidth((await readJson(a.state!)) as PipelineState));
    return { state, gates: { run: tools, hub: a.hub!, token, start: starts, save: () => saveState(a.state!, state), now, notes, until: now() + (command === 'renew' || state.cases.some((c) => c.after_record?.taken) ? ALONG_MS : WORK_MS) } };
  };
  const decodeJson = (raw: string, what: string) => {
    try { return JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) as unknown; }
    catch { throw new ExitFailure('invalid_parameters', `--result 不是 base64 编码的 JSON`, `把${what}编成 JSON 再取 base64 交给 --result`, { exitCode: SYSEXITS.EX_USAGE }); }
  };
  // Every answer that grows with the number of cases goes through answerLine: longer than a client hands back, it is kept in parts (functions/answer.ts).
  const reply = async (path: string, state: PipelineState, out: object) => {
    if (state.judge_was !== undefined) { notes.push(`自动化用例不再由 ${state.judge_was} 判断，改由通用大模型审核`); delete state.judge_was; }
    await saveState(path, state);
    process.stdout.write(await answerLine(notes.length ? { ...out, notes } : out, command) + '\n');
    return SYSEXITS.EX_OK;
  };
  try {
    if (command === 'init') {
      const a = parseCliOptions(rest, { 'recompose-run': true, 'plan-run': true, open: true, model: true, state: true }, 'pipeline.ts init --recompose-run <目录> --plan-run <目录> --open open-compile.json --model <模型> --state <新文件>') as Record<string, string>;
      if (existsSync(a.state)) throw new ExitFailure('occupied', `--state ${a.state} 已经存在，不覆盖`, '使用新文件名或从已有状态恢复', { exitCode: SYSEXITS.EX_TEMPFAIL });
      const state = await initState(a['recompose-run'], a['plan-run'], (await readJson(a.open)) as Record<string, unknown>, a.model);
      state.open = a.open;
      const actions: Action[] = [];
      await fill(state, { run: tools }, actions);
      return await reply(a.state, state, summary(state, actions));
    }
    if (command === 'resume') {
      const a = parseCliOptions(rest, { state: true, meanwhile: false, hub: true }, 'pipeline.ts resume --state <文件> [--meanwhile yes] --hub <MCP地址>') as Record<string, string>;
      if (a.meanwhile !== undefined && a.meanwhile !== 'yes') throw new CallFailure('invalid_parameters', `--meanwhile 收到 ${a.meanwhile.slice(0, 40)}，只能写 yes`, '写 --meanwhile yes，或不写这个选项');
      const { state, gates } = await serviceState(a);
      return await reply(a.state, state, await withSettled(state, await resume(state, gates, a.meanwhile === 'yes')));
    }
    if (command === 'next') {
      const a = parseCliOptions(rest, { state: true, finished: true, sent: false, hub: true, defer: false, 'not-returned': false, blocked: false, 'used-up': false, 'lacking-check': false, reason: false }, "pipeline.ts next --state <文件> --finished '<标签>' [--sent <这次派出的序号>] [--defer yes] [--not-returned '<编写没有交回的事实>'] [--blocked yes [--lacking-check <检查>] [--reason <编写写的原因，base64>]] [--used-up yes] --hub <MCP地址>") as Record<string, string>;
      for (const name of ['defer', 'blocked', 'used-up']) if (a[name] !== undefined && a[name] !== 'yes') throw new CallFailure('invalid_parameters', `--${name} 收到 ${a[name]!.slice(0, 40)}，只能写 yes`, `写 --${name} yes，或不写这个选项`);
      if (a.sent !== undefined && !/^[1-9]\d{0,5}$/.test(a.sent)) throw new CallFailure('invalid_parameters', `--sent 收到 ${a.sent.slice(0, 40)}，不是派出的序号`, '写派发时给的序号，或不写这个选项');
      const said = a.reason === undefined ? undefined : Buffer.from(a.reason, 'base64').toString('utf8').replace(/\s+/gu, ' ').trim().slice(0, NOTE_CHARS) || undefined;
      const { state, gates } = await serviceState(a);
      // It is kept in the state and goes on to a report: the one secret that this command knows does not.
      return await reply(a.state, state, await withSettled(state, await next(state, a.finished, gates, a.defer === 'yes', a['not-returned'], a.blocked === 'yes', a['used-up'] === 'yes', a['lacking-check'], gates.token ? said?.replaceAll(gates.token, '[REDACTED]') : said, a.sent === undefined ? undefined : Number(a.sent))));
    }
    if (command === 'collect') {
      const a = parseCliOptions(rest, { state: true, out: false, meanwhile: false, hub: false }, 'pipeline.ts collect --state <文件> [--out <自动化用例目录> [--meanwhile yes]] [--hub <MCP地址>]') as Record<string, string>;
      const token = a.hub === undefined ? undefined : hubToken((await readStdin())[0]);
      // Without --out the plans have been collected, and the test hosts alone are looked at.
      const state = (await readJson(a.state)) as PipelineState, collected = a.out === undefined ? {} : await collect(state, a.out, a.meanwhile === 'yes'), reads = state.host_reads;
      const found = !token || !reads ? { left: [], unread: [] } : await hostsLeft(state, async (host) => {
        const got = await readDevice(hubTools(parseHubOrigin(a.hub!), token, HOSTS_LEFT_WAIT_MS), { booking: reads.booking, device: host, line: PROCESS_LINE, inventory: reads.inventory, ...(reads.bed ? { bed: reads.bed } : {}) });
        return 'why' in got ? { why: got.why } : { text: got.output };
      }).catch(() => ({ left: [], unread: [] }));
      if (found.left.length) await keepLeft(state, found.left);
      process.stdout.write(await answerLine({ ...collected, ...(found.left.length ? { hosts_left: leftToTell(found.left) } : {}), ...(found.unread.length ? { hosts_unread: found.unread } : {}) }, 'collect') + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'stop-case') {
      const a = parseCliOptions(rest, { state: true, case: true, reason: true, english: false }, "pipeline.ts stop-case --state <文件> --case <序号> --reason '<Hub 拒收事实>' [--english <给编写子代理的英文，base64>]") as Record<string, string>;
      const state = withWidth((await readJson(a.state)) as PipelineState);
      stopCase(state, a.case, a.reason, a.english === undefined ? undefined : Buffer.from(a.english, 'base64').toString('utf8'));
      await asTheyWere(state);
      return await reply(a.state, state, await withSettled(state, summary(state, [])));
    }
    if (command === 'rework') {
      const a = parseCliOptions(rest, { state: true, open: true, returns: true, notes: false, 'without-unsent': false, hub: true }, "pipeline.ts rework --state <文件> --open <这一轮的 open-compile 文件> --returns <测试执行回传目录> [--notes <失败分析目录>] [--without-unsent yes] --hub <MCP地址>") as Record<string, string>;
      const { state, gates } = await serviceState(a);
      await waitsForWhole(state);
      return await reply(a.state, state, await rework(state, (await readJson(a.open)) as Record<string, unknown>, a.returns, a.notes, gates, onlyYes(a, 'without-unsent')));
    }
    if (command === 'apart') {
      const a = parseCliOptions(rest, { state: true, open: true, unjudged: true }, 'pipeline.ts apart --state <文件> --open <这一轮的 open-compile 文件> --unjudged <合并工具写的 unjudged.json>') as Record<string, string>;
      const state = withWidth((await readJson(a.state)) as PipelineState);
      return await reply(a.state, state, await takeApart(state, a.open, a.unjudged));
    }
    if (command === 'whole') {
      const a = parseCliOptions(rest, { state: true, open: true, end: false, said: false, refused: false, unjudged: false, 'after-sec': false, hub: true }, "pipeline.ts whole --state <文件> --open <这一轮的 open-compile 文件> [--after-sec <秒>] [--end cut | --end full | --end unsent [--said '<Hub 的答复>'] | --end refused [--said '<Hub 的答复>'] [--refused <合并工具写的 refused.json>] [--unjudged <合并工具写的 unjudged.json>]] --hub <MCP地址>") as Record<string, string>;
      if (a.end !== undefined && !['cut', 'full', 'unsent', 'refused'].includes(a.end)) throw new CallFailure('invalid_parameters', `--end 收到 ${a.end.slice(0, 40)}，只能写 cut、full、unsent 或 refused`, '写 --end cut、--end full、--end unsent 或 --end refused，或不写这个选项');
      const after = Number(a['after-sec'] ?? 0);
      if (!Number.isInteger(after) || after < 0 || after > 300) throw new CallFailure('invalid_parameters', `--after-sec 写 0 到 300 的整数秒（看到 ${a['after-sec']!.slice(0, 20)}）`, '改成提交前要等的秒数后重试');
      if (after) await pause(after * 1000);
      const { state, gates } = await serviceState(a), open = (await readJson(a.open)) as Record<string, unknown>;
      return await reply(a.state, state, a.end === undefined ? await openWhole(state, open, gates) : await endWhole(state, open, a.end === 'cut' ? { cut: true } : a.end === 'full' ? { full: true } : { ...(a.end === 'unsent' ? { unsent: true } : {}), said: a.said, refused: a.refused, unjudged: a.unjudged }, gates));
    }
    if (command === 'reopen') {
      const a = parseCliOptions(rest, { state: true, open: true, refused: false, waiting: false, hub: true }, "pipeline.ts reopen --state <文件> --open <这一轮的 open-compile 文件> [--refused <合并工具写的 refused.json> | --waiting yes] --hub <MCP地址>") as Record<string, string>;
      if (a.waiting !== undefined && (a.waiting !== 'yes' || a.refused !== undefined)) throw new CallFailure('invalid_parameters', `--waiting 收到 ${a.waiting.slice(0, 40)}${a.refused === undefined ? '' : '，同时写了 --refused'}，只能写 yes，也不和 --refused 一起写`, '写 --waiting yes，或不写这个选项');
      const { state, gates } = await serviceState(a), open = (await readJson(a.open)) as Record<string, unknown>;
      if (a.waiting === undefined) await waitsForWhole(state);
      return await reply(a.state, state, a.waiting === undefined ? await reopen(state, open, a.refused, gates) : await takeUp(state, open, gates));
    }
    if (command === 'renew') {
      const a = parseCliOptions(rest, { state: true, open: true, opened: false, recompose: false, documents: false, compare: false, booking: false, 'booking-acquired': false, hub: true }, "pipeline.ts renew --state <文件> --open <这一轮的 open-compile 文件> [--opened <这次编译最早的 open-compile 文件>] [--recompose yes] [--documents yes [--compare yes]] [--booking <test-bed 运行号> [--booking-acquired yes]] --hub <MCP地址>") as Record<string, string | undefined>;
      if (a.recompose !== undefined && a.recompose !== 'yes') throw new CallFailure('invalid_parameters', `--recompose 收到 ${a.recompose.slice(0, 40)}，只能写 yes`, '写 --recompose yes，或不写这个选项');
      if (a.documents !== undefined && a.documents !== 'yes') throw new CallFailure('invalid_parameters', `--documents 收到 ${a.documents.slice(0, 40)}，只能写 yes`, '写 --documents yes，或不写这个选项');
      const { state, gates } = await serviceState(a as Record<string, string>);
      const step = await renew(state, (await readJson(a.open!)) as Record<string, unknown>, { ...(a.booking ? { booking: a.booking, bookingAcquired: a['booking-acquired'] === 'yes' } : {}), ...(a.recompose ? { recompose: true } : {}), ...(a.documents ? { documents: true } : {}), ...(onlyYes(a, 'compare') ? { compare: true } : {}), ...(a.opened ? { opened: a.opened } : {}) }, gates);
      // Only looked at: the state stays as it is in its file.
      if (step.differs) { process.stdout.write(`${JSON.stringify(step)}\n`); return SYSEXITS.EX_OK; }
      return await reply(a.state!, state, step);
    }
    if (command === 'position') {
      const a = parseCliOptions(rest, { state: true, open: true, 'recompose-run': false, 'plan-run': false, scope: false, autoid: false, exclude: false, spec: false, batch: false, 'handed-in': false, 'opened-anew': false, 'without-unsent': false, last: false }, 'pipeline.ts position --state <文件> --open <open-compile 文件> [--recompose-run <目录>] [--plan-run <目录>] [--scope <范围文件>] [--autoid <autoid>] [--exclude <autoid,...>] [--spec <规格书列表文件>] [--batch <批号>] [--handed-in <这次启动重新提交过的脚本合并运行,...>] [--opened-anew <这次启动为 Hub 不再发的那次新建的脚本合并运行,...>] [--without-unsent yes] [--last yes]') as Record<string, string | undefined>;
      const launch = a.last === undefined ? undefined : await beginLaunch(dirname(a.state!));
      await ownLaunch();
      const at = await positionOf({ state: a.state!, open: a.open!, recomposeDir: a['recompose-run'] ?? 'recompose-run', planDir: a['plan-run'] ?? 'plan-run', ...(a.batch === undefined ? {} : { batch: batchNumber(a.batch) }), ...(a['handed-in'] === undefined ? {} : { handedIn: splitCsv(a['handed-in']) }), ...(a['opened-anew'] === undefined ? {} : { openedAnew: splitCsv(a['opened-anew']) }), ...(onlyYes(a, 'without-unsent') ? { withoutUnsent: true } : {}) }, { scope: a.scope, autoid: a.autoid, exclude: a.exclude, spec: a.spec });
      // The open tool refuses such a file too, and by then the compile of the folder would be put away.
      const listed = onlyYes(a, 'last') && at.opened.exists && a.spec !== undefined && a.spec !== 'none' ? await readFile(a.spec, 'utf8').catch(() => null) : null;
      if (listed !== null && isJson(listed)) try { parseSpecBindings(listed); } catch (error) { at.opened.specifications_refused = error instanceof Error ? error.message : String(error); }
      const previous = await previousNow({ state: a.state!, open: a.open!, recomposeDir: a['recompose-run'] ?? 'recompose-run', planDir: a['plan-run'] ?? 'plan-run' });
      const last = onlyYes(a, 'last') && at.opened.exists ? await lastCompile({ state: at.schedule?.state ?? a.state!, open: at.schedule?.open ?? a.open! }) : undefined;
      process.stdout.write(await answerLine({ ...at, ...(last ? { last } : {}), ...(launch ? { launch_number: launch } : {}), ...(previous ? { previous } : {}) }, 'position') + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'finish-scope') {
      const a = parseCliOptions(rest, { state: true, open: true, out: false, result: false }, 'pipeline.ts finish-scope --state <这个编译范围的状态文件> --open <工作目录里首个 open-compile 文件> [--out <交付目录> --result <交付目录里 delivery.json 的摘要>]') as Record<string, string | undefined>;
      process.stdout.write(await answerLine(await finishScope({ state: a.state!, open: a.open!, delivery: a.out, sha256: a.result }), 'finish-scope') + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'set-aside') {
      const a = parseCliOptions(rest, { state: true, open: true, 'recompose-run': false, 'plan-run': false, anew: false }, 'pipeline.ts set-aside --state <文件> --open <open-compile 文件> [--recompose-run <目录>] [--plan-run <目录>] [--anew yes]') as Record<string, string>;
      await ownLaunch();
      process.stdout.write(JSON.stringify(await setAside({ state: a.state, open: a.open, recomposeDir: a['recompose-run'] ?? 'recompose-run', planDir: a['plan-run'] ?? 'plan-run', ...(onlyYes(a, 'anew') ? { anew: true } : {}) })) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'end-previous' || command === 'previous-jobs') {
      const a = parseCliOptions(rest, (command === 'previous-jobs' ? { hub: true, wait: false } : { hub: true }) as Record<string, boolean>, command === 'end-previous' ? 'pipeline.ts end-previous --hub <MCP地址>' : 'pipeline.ts previous-jobs --hub <MCP地址> [--wait <秒数>]') as Record<string, string | undefined>;
      if (a.wait !== undefined && !/^[1-9][0-9]{0,2}$/.test(a.wait)) throw new CallFailure('invalid_parameters', `--wait 收到 ${a.wait.slice(0, 40)}`, '写 1 到 999 的秒数');
      const token = hubToken((await readStdin())[0]);
      await ownLaunch();
      process.stdout.write(JSON.stringify(command === 'end-previous' ? await endPrevious({ hub: a.hub!, token }) : await previousJobs({ hub: a.hub!, token, ...(a.wait === undefined ? {} : { waitMs: Number(a.wait) * 1000 }) })) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'inputs') {
      const a = parseCliOptions(rest, { state: true, open: true, hub: true }, 'pipeline.ts inputs --state <文件> --open <open-compile 文件> --hub <MCP地址>') as Record<string, string>;
      const token = hubToken((await readStdin())[0]);
      process.stdout.write(JSON.stringify(await compileInputs({ statePath: a.state, openPath: a.open, hub: a.hub, token })) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'booking') {
      const a = parseCliOptions(rest, { open: true, booking: true, hub: true }, 'pipeline.ts booking --open <这一轮的 open-compile 文件> --booking <这次启动给的预订> --hub <MCP地址>') as Record<string, string>;
      const token = hubToken((await readStdin())[0]), asked = await tools('case-compile', 'round-booking.ts', ['--hub', a.hub, '--open', a.open, '--booking', a.booking], `${token}\n`);
      if (asked.code !== 0) throw stepFailure('测试环境的预订现在不能用', asked);
      process.stdout.write(asked.stdout.trim().split(/\r?\n/).pop()! + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'rebook') {
      const a = parseCliOptions(rest, { state: true, open: true, booking: true, 'booking-acquired': false, 'install-run': false }, 'pipeline.ts rebook --state <文件> --open <这一轮的 open-compile 文件> --booking <这次启动给的预订> [--booking-acquired yes] [--install-run <这份预订的装构建运行号>]') as Record<string, string>;
      const state = withWidth((await readJson(a.state)) as PipelineState);
      return await reply(a.state, state, await rebook(state, a.state, a.open, { booking: a.booking, bookingAcquired: a['booking-acquired'] === 'yes', ...(a['install-run'] === undefined ? {} : { installRun: a['install-run'] }) }, { save: () => saveState(a.state, state) }));
    }
    if (command === 'plan-fault') {
      const a = parseCliOptions(rest, { state: true, case: false, result: false, last: false }, 'pipeline.ts plan-fault --state <文件> [--case <序号> --result <base64> [--last yes]]') as Record<string, string | undefined>;
      if ((a.case === undefined) !== (a.result === undefined)) throw new CallFailure('invalid_parameters', `只写了 ${a.case === undefined ? '--result' : '--case'}`, '--case 和 --result 一起写，或都不写');
      const state = (await readJson(a.state!)) as PipelineState;
      process.stdout.write(await answerLine(a.case === undefined ? await (async () => { const notMade: Parameters<typeof askPlanFaults>[2] = [], cases = await askPlanFaults(state, tools, notMade); return { cases, ...(notMade.length ? { not_made: notMade } : {}) }; })() : await keepPlanFault(state, a.case, decodeJson(a.result!, '对自动化用例的回答'), a.last === 'yes'), 'plan-fault') + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'note') {
      const a = parseCliOptions(rest, { dir: true, autoid: true, index: true, round: true, result: true, returns: false, item: false, run: false }, NOTE_USAGE) as Record<string, string>;
      if (!/^[1-9][0-9]{0,2}$/.test(a.round)) throw new NoteValidationError(`Invalid --round "${a.round}": expected an integer >= 1.`, `Usage: ${NOTE_USAGE}`, SYSEXITS.EX_USAGE);
      let decoded: unknown;
      try { decoded = JSON.parse(Buffer.from(a.result, 'base64').toString('utf8')) as unknown; }
      catch { throw new NoteValidationError('--result is not valid base64-encoded JSON.', 'Encode the conclusion JSON object as base64.', SYSEXITS.EX_USAGE); }
      const written = await recordNote({ dir: a.dir, autoid: a.autoid, index: a.index, round: Number(a.round), result: decoded, ...(a.returns === undefined ? {} : { returns: a.returns }), ...(a.item === undefined ? {} : { item: a.item }), ...(a.run === undefined ? {} : { run: a.run }) });
      process.stdout.write(JSON.stringify({ written: written.file, autoid: a.autoid, round: Number(a.round), ...(written.left.length ? { left_out: written.left } : {}), ...(Object.keys(written.own).length ? { own_words: written.own } : {}) }) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'left-open') {
      const a = parseCliOptions(rest, { state: true }, 'pipeline.ts left-open --state <文件>') as Record<string, string>;
      // Not by answerLine: a long answer is kept in the folder in which the subagents work.
      process.stdout.write(JSON.stringify({ cases: await leftOpen((await readJson(a.state!)) as PipelineState) }) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'checkpoint') {
      const a = parseCliOptions(rest, { state: true, result: !rest.includes('--stopped'), stopped: false }, 'pipeline.ts checkpoint --state <文件> --result <base64>') as Record<string, string>;
      if (a.stopped !== undefined) {
        const value = decodeJson(a.stopped, '--stopped'), stopped = isRecord(value) ? value : {}, kept = join(dirname(a.state), STOPS_FILE), far = await farOf(await readJson(a.state).catch(() => null));
        await mkdir(dirname(kept), { recursive: true, mode: 0o700 });
        await appendFile(kept, JSON.stringify({ at: new Date(now()).toISOString(), ...Object.fromEntries(['step', 'kind', 'reason', 'detail'].flatMap((key) => (typeof stopped[key] === 'string' ? [[key, stopped[key]]] : []))), ...(far ? { far } : {}) }) + '\n', { mode: 0o600 });
        process.stdout.write(JSON.stringify({ written: kept, ...(far ? { far } : {}) }) + '\n');
        return SYSEXITS.EX_OK;
      }
      const checkpoint = decodeJson(a.result!, '检查点状态');
      if (!isRecord(checkpoint) || checkpoint.schema !== 'compile-checkpoint@1') throw new ExitFailure('invalid_parameters', '--result 不是 compile-checkpoint@1 检查点 JSON', '使用有效的 compile-checkpoint@1 检查点重试', { exitCode: SYSEXITS.EX_DATAERR });
      const target = join(dirname(a.state), CHECKPOINT_FILE);
      // The flow keeps the checkpoint it read and writes it whole; the bookings a closing tool recorded as released since are not in it and are not lost by it.
      await ownLaunch();
      const recorded = await readJson(target).catch(() => null);
      const released = unionReleased(isRecord(recorded) ? recorded.released_bookings : undefined, checkpoint.released_bookings);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await replaceFile(target, JSON.stringify(released.length ? { ...checkpoint, released_bookings: released } : checkpoint, null, 2) + '\n');
      process.stdout.write(JSON.stringify({ schema: 'compile-checkpoint@1', written: target, node: checkpoint.node }) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'stop') {
      // Without --end this stops the compile as the user asked; with it, it closes the launch of a compile that ends without a delivery (settleCompile).
      const a = parseCliOptions(rest, { state: true, hub: true, end: false, open: false, runs: false, 'keep-booking': false, 'release-booking': false, booking: false, 'booking-acquired': false }, 'pipeline.ts stop --state <文件> --hub <MCP地址> [--end nothing_delivered|not_opened] [--open <open-compile 文件>] [--runs <运行,...>] [--keep-booking yes|--release-booking yes] [--booking <test-bed 预订号> [--booking-acquired yes]]') as Record<string, string>;
      if (a.end !== undefined && a.end !== 'nothing_delivered' && a.end !== 'not_opened') throw new ExitFailure('invalid_parameters', `--end 只能写 nothing_delivered 或 not_opened（收到 ${a.end.slice(0, 40)}）`, '改写 --end 后重试，或不写它（用户要求停下）', { exitCode: SYSEXITS.EX_USAGE });
      if (a['keep-booking'] !== undefined && a['release-booking'] !== undefined) throw new ExitFailure('invalid_parameters', '--keep-booking 和 --release-booking 不能一起写', '只写其中一个或都不写后重试', { exitCode: SYSEXITS.EX_USAGE });
      if (a['keep-booking'] !== undefined && a['keep-booking'] !== 'yes') throw new ExitFailure('invalid_parameters', '--keep-booking 只能写 yes', '写 --keep-booking yes 或省略该选项后重试', { exitCode: SYSEXITS.EX_USAGE });
      if (a['release-booking'] !== undefined && a['release-booking'] !== 'yes') throw new ExitFailure('invalid_parameters', '--release-booking 只能写 yes', '写 --release-booking yes 或省略该选项后重试', { exitCode: SYSEXITS.EX_USAGE });
      if (a.end === 'not_opened' && a['release-booking'] !== undefined) throw new ExitFailure('invalid_parameters', '--release-booking 不能和 --end not_opened 一起写：没有开成的编译只释放这次启动自己预订的那一份', '去掉 --release-booking 后重试', { exitCode: SYSEXITS.EX_USAGE });
      const booking = givenBookingOf(a);
      if ('problem' in booking) throw new ExitFailure('invalid_parameters', booking.problem, booking.fix, { exitCode: SYSEXITS.EX_USAGE });
      const token = hubToken((await readStdin())[0]);
      if (a.end === undefined) Object.assign(a, await closingPaths({ state: a.state!, open: a.open }));
      const closing = { statePath: a.state!, hub: a.hub!, openPath: a.open, runs: splitCsv(a.runs), keepBooking: a['keep-booking'] === 'yes', releaseBooking: a['release-booking'] === 'yes', ...(booking.given ? { booking: booking.given } : {}), token };
      // A stop takes the folder: what is still at work for it ends at its next command.
      if (a.end === undefined) await beginLaunch(dirname(a.state!)); else await ownLaunch();
      const out = a.end === undefined ? await stopCompile(closing) : await settleCompile({ ...closing, end: a.end as SettleEnd });
      process.stdout.write(JSON.stringify(out) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'answer') {
      const a = parseCliOptions(rest, { file: true, part: true }, 'pipeline.ts answer --file tool-answers/<名字> --part <第几段>') as Record<string, string>;
      process.stdout.write(await answerPart(a.file, a.part) + '\n');
      return SYSEXITS.EX_OK;
    }
    throw new ExitFailure('invalid_parameters', '子命令只有 init、resume、next、collect、rework、apart、whole、reopen、renew、booking、rebook、position、finish-scope、inputs、set-aside、end-previous、previous-jobs、plan-fault、note、left-open、checkpoint、stop、answer', '请使用合法子命令重试', { exitCode: SYSEXITS.EX_USAGE });
  } catch (error) {
    if (error instanceof NoteValidationError) {
      process.stderr.write(error.english + '\n');
      return error.exitCode!;
    }
    if (error instanceof StillReading) { process.stdout.write(JSON.stringify(error.payload) + '\n'); return SYSEXITS.EX_TEMPFAIL; }
    const code = error instanceof NotReady ? error.exitCode : clientErrorExitCode(error);
    process.stderr.write(formatClientCallError(error) + '\n');
    process.stdout.write(kindLine(failureOf(error)));
    return code;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
