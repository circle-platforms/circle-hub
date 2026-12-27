// Why a test case did not pass, in the one sentence that the reports of a delivery, the last reply and junit.xml show of it. The owner asked for it on 2026-12-24: a report had
// paragraphs of counts, steps and quotes for each case and did not say why the case failed. What the sentence rests on stands in delivery.json.
//
// It comes from the one who knows the cause: the program, which has a fixed sentence for each thing it records itself, or the failure analysis, which hands one in (root_cause).
import type { StopKind } from './stop-words.ts';
import { ownWordsIn } from './own-words.ts';
import { plainWords } from './plan-defaults.ts';
import type { Attribution } from './generated/vocabulary.ts';

const UNFIT = '没有写出能通过检查的自动化用例。', UNWRITTEN = '没有写出自动化用例。', UNAUDITED = '自动化用例的审核没有做完。', DIFFERS = '设备的表现和预期不一致。';
export const UNKNOWN_CAUSE = '原因还没有查明。';
/** Of a case whose last analysis laid the failure on the device, where nothing that the program has recorded shows a defect of it. */
export const UNSHOWN = '设备的输出和预期结果不同，没有证实是设备缺陷。';

/** What the program knows of a case from its own records, whatever a model said of it. */
export const RECORDED_CAUSE = {
  unfit: UNFIT,
  left_out: '用户要求这次不编译这条用例。',
  no_environment: '测试环境没有准备好，用例没有执行。',
  turned_down: '执行器没有执行这份自动化用例 Excel。',
  cut_short: '前面的用例出错，执行器提前停止了。',
  varies: '同一份自动化用例有时通过，有时不通过，原因还没有查明。',
  not_sent: '自动化用例里有执行器不执行的命令，没有得到这条用例的结果。',
  misread: '检查读到的是别的命令的输出，没有得到这条用例的结果。',
  no_output: '执行器没有交回设备输出。',
  part_output: '设备输出不完整，无法判断。',
  unproven: '没能证实这次测试执行的结果。',
  overlooked: '设备输出里有执行失败的提示，自动化用例没有检查到。',
  together: '同一份 Excel 里有别的用例没有通过，这条没有单独交付。',
  unclear: '测试用例写得不明确，需要作者澄清。',
  lacking: '缺少编写自动化用例所需的资料。',
} as const;

const COMPARING = '执行器还不能比较前后两次读数。';
/** What people are told of a case whose expected result needs a check that the executor does not have, by the kind of that check in the form of a plan. A kind that is not here has the sentence of the stop. */
export const LACKING_CHECK: Readonly<Record<string, string>> = { same: COMPARING, differs: COMPARING };
/** Where the compile itself is at fault (COMPILE_FAULTS of stop-words.ts), the sentence names the step that was not done. That a call brought no answer does not say why: the model service, or a subagent that used up its requests. */
const STOP_CAUSE = {
  recompose_unanswered: '用例重组没有做完。', record_task_not_made: '用例重组的任务没有生成。', record_unanswered: '重组后的用例提交以后，没有收到答复。', record_unjudged: '重组后的用例没有检查完。', record_unverified: '重组后的用例和本机保存的不一致。',
  task_not_made: '脚本编写的任务没有生成。', write_unanswered: '脚本编写没有做完。', judge_refused: '判断服务没有给出结论，自动化用例没有检查完。', audit_unanswered: UNAUDITED, audit_unfinished: UNAUDITED, check_unmade: '自动化用例没有检查完。', hub_unjudged: '自动化用例没有检查完。',
  expectation_missing: '作者没有写这条用例的预期结果。', record_missing: '用例重组没有写出结果。', record_refused: '重组后的用例没有通过检查。', plan_missing: UNWRITTEN, writer_skipped: UNWRITTEN, plan_refused: UNFIT, command_repeated: UNFIT, hub_refused: UNFIT, audit_refused: '自动化用例没有测到作者要测的内容。',
  workbook_refused: '合并出的自动化用例 Excel 没有通过检查。',
  no_session: '测试环境没有这条用例需要的分区或账号。',
  defect_ruled: DIFFERS,
  check_lacking: '执行器还没有这条用例需要的检查。',
} as const satisfies Record<StopKind, string>;

/** Where the cause of a case that was closed is named by its closing and no sentence was handed in. */
export const CLOSED_CAUSE = { device_defect: DIFFERS, unsupported: '设备不支持这项功能。', conflict_manual: '测试用例的要求和手册不一致。', conflict_specification: '测试用例的要求和规格书不一致。' } as const;

/** What an analysis without the sentence, one of an earlier version, says by its registered code alone. */
export const ATTRIBUTION_CAUSE = {
  data_gap: '缺少判断所需的资料。',
  author_input: '测试用例的要求和手册或规格书不一致。',
  producer_error: '自动化用例写得不对。',
  transient: '执行时出现了临时故障。',
  target_side: DIFFERS,
  unattributed: UNKNOWN_CAUSE,
} as const satisfies Record<Attribution, string>;

/** What still reads as one sentence in a table. The form asks for about 30 characters. Of 225 causes recorded without that demand the shortest first sentence has 107. */
const READABLE = 80;
/** The first sentence of a text, on one line and closed by one full stop. A full stop within quotation marks does not end it. Undefined where there is none that can be read at a glance. */
export function readableSentence(text: string | undefined): string | undefined {
  const flat = plainWords(text ?? '');
  let depth = 0, end = flat.length;
  for (let at = 0; at < flat.length; at++) {
    const sign = flat[at]!;
    if (sign === '“') depth++;
    else if (sign === '”') depth = Math.max(0, depth - 1);
    else if (depth === 0 && '。！？'.includes(sign)) { end = at; break; }
  }
  const said = flat.slice(0, end).replace(/[\s.；，;,]+$/u, '');
  return said === '' || said.length > READABLE ? undefined : `${said}。`;
}
/** The same of a text that nobody has held to the words of its readers, such as the cause of an analysis without the sentence or the reason of a writer: none where it has a word of the compile's own workings (own-words.ts). */
export const plainSentence = (text: string | undefined): string | undefined => { const sentence = readableSentence(text); return sentence === undefined || ownWordsIn([sentence]).length ? undefined : sentence; };
/** The stops that a writer brings about who hands back that it was blocked. */
const BY_WRITER: ReadonlySet<StopKind> = new Set<StopKind>(['plan_missing', 'check_lacking']);
/** Why a case stopped before it ran. A state written before the kinds were recorded has none. `writer`: what its writer said of the obstacle, which stands in the place of the sentence below where people can read it; where not, a case that waits for a check of the executor has the sentence that says which (`lacks`). `said`: a writer that leaves a case out knows why, and says it for people; of a check that the executor lacks it is the sentence below, and of a case without an expected result what the program read in the mind map. */
export const stopCause = (kind: StopKind | undefined, said?: string, writer?: string, lacks?: string): string => (kind === undefined ? '这条用例的检查没有做完。' : writer !== undefined && BY_WRITER.has(kind) ? plainSentence(writer) ?? (kind === 'check_lacking' ? lackingCause(lacks) : '编写自动化用例的模型说这一条写不成。') : (kind === 'writer_skipped' ? plainSentence(said) : kind === 'check_lacking' || kind === 'expectation_missing' ? readableSentence(said) : undefined) ?? STOP_CAUSE[kind]);
/** Whether that sentence is a model's: that a plan does not test what its author asked for, which check an expected result needs, and why a writer left a case out. */
export const stopJudged = (kind: StopKind | undefined, said?: string, writer?: string): boolean => writer !== undefined && kind !== undefined && BY_WRITER.has(kind) || kind === 'audit_refused' || kind === 'check_lacking' || kind === 'writer_skipped' && plainSentence(said) !== undefined;
/** The sentence for people of a case that waits for this kind of check (LACKING_CHECK). */
export const lackingCause = (check: string | undefined): string => LACKING_CHECK[check ?? ''] ?? STOP_CAUSE.check_lacking;

/** Whether a word that a model gives for a name says that there is none, where the form has null for that. A report had told the makers of a device that a model found step "None" of a plan at fault. */
export const namesNone = (word: string): boolean => /^(?:none|null|nil|n\/a|-+|无|没有)?$/i.test(word.trim());
