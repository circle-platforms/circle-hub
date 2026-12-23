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
  record_unverified: 'Hub 收下了重组后的用例，但和本机留的原稿对不上，没有接着编写',
  task_not_made: '给子代理的任务没有生成',
  no_session: '测试用例要求的分区或身份，在这个测试环境里没有对应的会话',
  plan_missing: '编写没有交出新的自动化用例',
  plan_refused: '写好的自动化用例没有通过检查',
  // Only in states written up to 3.39: such a plan is no longer sent back.
  command_repeated: '新写的自动化用例又用了设备已经拒绝过的命令',
  writer_skipped: '编写模型声明不写这一条',
  audit_refused: '独立审核认为自动化用例没有保留测试用例的原意',
  audit_unfinished: '独立审核没有给出结论',
  hub_refused: 'Hub 没有收下写好的自动化用例',
} as const;
export type StopKind = keyof typeof STOPS;
/** `said`: the words of whoever stopped the case. The reason a writer gives for leaving a case out is written for people, so they read it. A state written before the kinds were recorded has no kind. */
export const stopWords = (kind: StopKind | undefined, said?: string): string => (kind === undefined ? '编写或检查没有做完' : kind === 'writer_skipped' && said ? said : STOPS[kind]);

/** A case that is left out, as a position, the result of a launch and the index of the scopes hold it: the reason people are told, and what the tool, the Hub or the model said where one stopped the case. */
export interface LeftOut { autoid: string; title: string; reason: string; kind?: StopKind; said?: string }
export const leftOut = (c: { autoid: string; title?: string; excluded?: string; stopped?: string; stop_kind?: StopKind }): LeftOut =>
  ({ autoid: c.autoid, title: c.title ?? '', reason: c.excluded ?? '', ...(c.stopped === undefined ? {} : { ...(c.stop_kind ? { kind: c.stop_kind } : {}), said: c.stopped }) });
