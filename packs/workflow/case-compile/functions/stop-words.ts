import { stopCause, stopJudged } from './root-cause.ts';

/**
 * Why a case stopped before it ran, as the people who read a delivery are told it. What a tool, the Hub or a model said itself stands beside it, in the state, in the
 * result of the launch and in delivery.json: it is written for whoever changes the plan, in part in English, and names places in files that a reader of the report does
 * not have.
 */
export const STOPS = {
  judge_refused: '判定服务没有给出结论',
  record_missing: '用例重组没有交出结果',
  record_refused: '重组后的用例没有通过检查',
  record_unanswered: 'Hub 没有确认收到重组后的用例',
  record_unverified: 'Hub 收到的重组结果和本机保存的不一致',
  record_task_not_made: '给用例重组子代理的任务没有生成',
  // What the program read of the case in the mind map stands behind it (`said`), with what its author has to add.
  expectation_missing: '作者没有写预期结果',
  task_not_made: '给编写子代理的任务没有生成',
  no_session: '测试环境没有这条用例需要的分区或账号',
  plan_missing: '编写没有交出新的自动化用例',
  plan_refused: '写好的自动化用例没有通过检查',
  // Only in states written up to 3.39: such a plan is no longer sent back.
  command_repeated: '新写的自动化用例又用了设备已经拒绝过的命令',
  writer_skipped: '脚本编写时决定不写这一条',
  check_unmade: '检查工具没有给出写好的自动化用例的检查结果',
  audit_refused: '写好的自动化用例没有通过审核',
  audit_unfinished: '独立审核没有给出结论',
  hub_refused: 'Hub 没有收下写好的自动化用例',
  workbook_refused: '合并出的自动化用例 Excel 没有通过 Hub 检查',
  recompose_unanswered: '用例重组没有得到模型的回答',
  record_unjudged: '重组后的用例交给 Hub 检查，没有得到结论',
  write_unanswered: '编写没有交回结果，也没有留下新的自动化用例',
  audit_unanswered: '写好的自动化用例没有得到独立审核的回答',
  hub_unjudged: '写好的自动化用例交给 Hub 检查，没有得到结论',
  // The words of the closing of such a case (CLOSING.ruled_defect of delivery.ts), which it is left out with.
  defect_ruled: '设备的缺陷，没有再重新编写',
  // By these words too a case is left out, and stays so until a run is opened whose executor has the check (renew of tools/pipeline.ts).
  check_lacking: '执行器没有预期结果需要的检查，有了以后再编译这一条',
} as const;
export type StopKind = keyof typeof STOPS;
/** What kept the plan of a case that was closed before from running again: a stop, or that its workbook did not reach the devices. */
export type NotAgain = StopKind | 'not_sent';
/**
 * Stops that say nothing of the case: whoever was to judge it gave no judgement. The Hub took what was handed in, twice, and came to none, or never answered for a record; the call of its
 * subagent brought no answer; the program that checks a plan failed itself, twice; or the audit of a plan was not made, or left no verdict that can be used, from a second auditor either. Only a judgement that was made ends a case, so this one waits: what was
 * finished of it stays as it is, none of its rounds is used, and it goes on from there once the others have ended and at every later launch (tools/pipeline.ts reopen --waiting).
 */
export const WAITS: ReadonlySet<StopKind | undefined> = new Set<StopKind>(['recompose_unanswered', 'record_unanswered', 'record_unjudged', 'write_unanswered', 'check_unmade', 'audit_unanswered', 'audit_unfinished', 'hub_unjudged']);
/**
 * Stops that are a fault of the compile itself: a step of it was not done or came to no end, whoever was to do it, and that says nothing of the case or of the device. The report has them in a class of their own.
 * Of the 25 cases that a delivery of 2026-12-24 listed as not passed 24 were of this kind: the check of the Hub had run over its limit.
 */
export const COMPILE_FAULTS: ReadonlySet<StopKind | undefined> = new Set<StopKind | undefined>([...WAITS, 'judge_refused', 'record_task_not_made', 'task_not_made', 'record_unverified', 'workbook_refused']);
/** Of the stops that wait, the ones whose plan is written and has had no audit to its end: when they are taken up it goes through the checks and its audit, and no writer is asked for another. */
export const auditOpen = (kind: StopKind | undefined): boolean => kind === 'audit_unanswered' || kind === 'audit_unfinished' || kind === 'check_unmade';
/**
 * `said`: the words of whoever stopped the case. The reason a writer gives for leaving a case out is written for people, so they read it, and so do the statements of the Hub, which are all that is
 * known of a case it did not judge. A state written before the kinds were recorded has no kind.
 */
export const stopWords = (kind: StopKind | undefined, said?: string): string =>
  (kind === undefined ? '编写或检查没有做完' : (kind === 'writer_skipped' || kind === 'expectation_missing') && said ? said : (kind === 'record_unjudged' || kind === 'hub_unjudged') && said ? `${STOPS[kind]}（Hub 的答复：${said}）` : STOPS[kind]);

export const notAgainWords = (kind: NotAgain): string => (kind === 'not_sent' ? '测试执行没有发到设备' : stopWords(kind));

/**
 * A case that is left out, as a position, the result of a launch and the index of the scopes hold it: the reason people are told, and what the tool, the Hub or the model said where one stopped the case.
 * `cause`: the sentence a last reply gives for it where nothing is delivered. `judged`: that sentence is a model's. `compile_fault`: what stopped it is a fault of the compile itself. `ran`: it was on the devices, and did not pass.
 */
export interface LeftOut { autoid: string; title: string; reason: string; cause?: string; judged?: true; compile_fault?: true; kind?: StopKind; said?: string; ran?: true }
export const leftOut = (c: { autoid: string; title?: string; excluded?: string; stopped?: string; stop_kind?: StopKind; writer_said?: string; lacks?: string }): LeftOut =>
  ({ autoid: c.autoid, title: c.title ?? '', reason: c.excluded ?? '', ...(c.stopped === undefined ? {} : { cause: stopCause(c.stop_kind, c.stopped, c.writer_said, c.lacks), ...(stopJudged(c.stop_kind, c.stopped, c.writer_said) ? { judged: true as const } : {}), ...(COMPILE_FAULTS.has(c.stop_kind) ? { compile_fault: true as const } : {}), ...(c.stop_kind ? { kind: c.stop_kind } : {}), said: c.stopped }) });
