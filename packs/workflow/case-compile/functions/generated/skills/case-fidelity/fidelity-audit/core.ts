import { createHash } from 'node:crypto';
import type { CallErrorCategory } from './vocabulary.ts';

export const FIDELITY_VERDICTS = ['preserved', 'changed', 'unrealized'] as const;
export type FidelityVerdict = typeof FIDELITY_VERDICTS[number];
export const BRIEF_SCHEMA = 'scenario-fidelity-brief@4' as const;
const BRIEF_SCHEMA_V3 = 'scenario-fidelity-brief@3' as const, BRIEF_SCHEMA_V2 = 'scenario-fidelity-brief@2' as const;
/** The earlier briefs whose digests are still recomputed: scenario-fidelity-brief@2, @3 as releases 1.3.0 and 1.4.0 of this pack wrote it, and @4 as 1.5.0, 1.6.0, 1.7.0, 1.8.0 and 1.9.0 did. That of 1.6.1 is the same as that of 1.6.0. */
export type EarlierBrief = '@2' | '1.3.0' | '1.4.0' | '1.5.0' | '1.6.0' | '1.7.0' | '1.8.0' | '1.9.0';
/** Whether a form is that of 1.8.0 or an earlier one: 1.9.0 has the blocks and the services as today. */
const upTo180 = (form: EarlierBrief | null): boolean => form !== null && form !== '1.9.0';

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);

export class FidelityCallError extends Error {
  readonly category: CallErrorCategory;
  readonly fact: string;
  readonly next_action: string;
  constructor(category: CallErrorCategory, fact: string, next_action: string) {
    super(formatFidelityCallError(category, fact, next_action));
    this.category = category;
    this.fact = fact;
    this.next_action = next_action;
  }
}

const CATEGORY_TEXT: Record<CallErrorCategory, string> = {
  invalid_parameters: 'Invalid parameters', permission_denied: 'Permission denied', not_found: 'Not found', occupied: 'Occupied', temporarily_unavailable: 'Temporarily unavailable',
};

export function formatFidelityCallError(category: CallErrorCategory, fact: string, nextAction: string): string {
  const f = fact.trim().replace(/[。.]+$/u, ''), n = nextAction.trim().replace(/[。.]+$/u, '');
  return `${CATEGORY_TEXT[category]}: ${f}. Next: ${n}.`;
}

export function canonicalJson(value: unknown, depth = 0): string {
  if (depth > 1000) throw new FidelityCallError('invalid_parameters', 'JSON nesting exceeds 1000 levels', 'Provide complete JSON nested at most 1000 levels deep');
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'string') { if (!value.isWellFormed()) throw new FidelityCallError('invalid_parameters', 'JSON contains invalid Unicode (unpaired surrogate)', 'Provide the original JSON without unpaired surrogates'); return JSON.stringify(value); }
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw new FidelityCallError('invalid_parameters', 'JSON contains a non-finite number', 'Provide finite JSON numbers only'); return JSON.stringify(value); }
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v, depth + 1)).join(',')}]`;
  if (typeof value !== 'object') throw new FidelityCallError('invalid_parameters', 'Input is not complete JSON', 'Provide a valid JSON value');
  return `{${Object.keys(value).sort().map((k) => `${canonicalJson(k)}:${canonicalJson((value as Record<string, unknown>)[k], depth + 1)}`).join(',')}}`;
}

const sha = (value: unknown): string => createHash('sha256').update(canonicalJson(value)).digest('hex');

/**
 * What the auditor of a plan is asked. It is one question: on 423 real audits up to 2026-12-23 nine long rules sent 15 plans back, nine of them because no assertion
 * showed an expected fact, and more than half of the thinking went to added steps, their grounds and their undo, which a program checks or which change no result.
 * Before a text of it changes, scripts/real/audit-set.ts measures both texts on plans whose faults are known.
 * Two clauses keep "each of them" to the words of the author. What a step says of an answer that it presupposes was taken for a result in 11 audits of 44, for the step also says to look at the answer; since the
 * text says that it is a condition there too, in 1 of 102. And a plan that shows by its effect that a limit holds, and prints a counter besides, went back in each of seven measurements, for nothing reads the counter;
 * since no value counts that the plan alone prints, in none of three.
 * The third paragraph is about what a step asks the device to do. The text of 1.7.0 spoke only of what a step names, and said of a note for a branch that a part of it that is left out sends no plan back: 34 of 45 auditors who let a
 * plan go that did not do what the step asks named in disclosure what it lacked (2026-12-25). It says no more than that this is a condition. Which plans fail it is for the auditor to see: no sentence here describes a kind of plan that
 * auditors have overlooked (the owner's decision of 2026-12-25).
 */
const AUDIT_QUESTION = [
  'The plan under blocks passes a device when every entry under asserts holds; nobody reads any other output. Would it pass a device that does not do what the author of the test case expects? Such a device is a counterexample and sends the plan back to its writer.',
  'The steps say what is done and under which conditions. What a step names without saying to check it is a condition, even where it reads like an outcome or the step also says to look at an output: a value, a size, a number, an order, an earlier state, what is left unset. Look for it in the commands and scripts of the plan, not under asserts: nothing has to read it. What is left unset is kept by setting nothing.',
  'What a step asks the device to do, also through the request of a client, is a condition too. Where a condition is not brought about, or with another value, a device that fails only under it passes, and is a counterexample.',
  'Then take each expected result, and what a step says to check. Where one names several things in words of its own, take each of them, but no value that the plan prints and the author never names. Think of the one device that fails this one in the most likely way and does everything else right. An entry that names another side, row or place than the author does still holds with it. Where the author names a value and no place to see it, an entry settles it that reads it in what the device sends or does; the echo of a setting settles nothing. Where all entries hold, it is a counterexample. One that fails in a rarer way, such as with a number that begins with the right one, sends no plan back. Where the words leave open what belongs to them, disclosure names what nothing reads.',
  'Nothing else sends a plan back: names, addresses and tools of its own, steps that only read or wait, the order of reads, an extra setting that changes none of this, an entry that a right device may fail.',
] as const;
/**
 * Stands behind the question where a plan checks a number by its range. Asked without it, three of eight audits of one right plan wanted the exact age of a connection, which no plan can know
 * beforehand. Up to release 1.6.1 it spoke of every range alike: a plan that took any number from 1 to 1000 for a count that could only be 1 was refused in one audit of four, and in seven of ten with these words, which is
 * not often enough to send it back each time.
 */
const AUDIT_RANGES = 'A number that the case or the plan itself settles is checked as that number. One that no plan can name beforehand, such as an age, is checked by a range, min to max: there a wrong number inside the range is no counterexample. A range so wide that no plainly wrong number lies outside it settles nothing.';
/**
 * Asked besides where the author wrote something for a whole branch. Such a note stands above many cases, and none has to do all of it. On 2026-12-24 none of six auditors who saw only the note
 * said that the plan leaves half of it out; asked this too, seven of eight did, and none of them sent a plan back for it.
 * In 1.7.0 it said besides that a part left out sends no plan back. Of 114 faulty plans that were let go then, 49 went with these words, also where the plan did something else than the note says. What the note means
 * for a case is for the auditor to see: the text says whose words it is, and draws no conclusion from it (the owner's decision of 2026-12-25).
 */
const NOTES_QUESTION = 'branch_notes is what the author wrote once for every case below a level of the path. disclosure names what the plan leaves out of it.';
/**
 * Asked besides where the plan goes to services of the test environment. Without it a plan that two earlier audits had released, and that had passed on the device twice, was sent back by four auditors of four
 * on 2026-12-24: they took the port, the file and the login of the service for conditions of the author that the writer had changed.
 */
const SERVICES_QUESTION = 'services are registered in this test environment in the place of the servers the author names. A command that goes to one has its port, its account and password, and the path of its file. Where the author only names those of another server, they are like an address: no condition that was changed. Where the author asks something of them, that is a condition like any other. The protocol, the tool, its options and the expected results are the author\'s as before.';
/** Stands behind the text on the conditions where a step or an expected result has a reading. */
const AUDIT_READINGS = 'read_as and why, at a step or an expected result, are how another model read it for this build: they explain the words of the author, and add no condition and nothing to check.';
/** When an entry under asserts holds, for the kinds that a plan has. */
const ENTRY_HOLDS: Readonly<Record<string, string>> = {
  found: 'its whole text stands somewhere in the output of the block, with the values in it; behind a text that is only a name any value may stand',
  abs_found: 'its whole text stands somewhere in the output of the block, blank for blank, with the values in it; behind a text that is only a name any value may stand',
  not_found: 'its text stands nowhere in the output of the block, so also when the output is empty',
  found_times: 'its text stands in the output of the block exactly count times',
  number_before: 'a number from min to max stands directly before its text, somewhere in the output of the block',
  number_after: 'a number from min to max stands directly after its text, somewhere in the output of the block',
  equals: 'the whole output of the block is its text',
  has_row: 'the table in the output named under of has this row',
  same: 'the two kept texts are the same',
  differs: 'the two kept texts are not the same',
  registered: 'the executor, which makes this check of the block by itself, finds it met',
};
/** How it answers. The form is the one a judgment has had since scenario-fidelity-brief@2, so what takes a verdict over reads old and new ones alike. */
const AUDIT_ANSWER: readonly string[] = [
  'Write one JSON object with the keys steps and disclosure, and no other key.',
  'steps has one row for each author step: {"n", "verdict", "step_indices", "rationale"}. verdict is "changed" for the step that your counterexample concerns and "preserved" for every other one. step_indices: for "changed" the index of the blocks that the counterexample is about, for "preserved" of at least one block that carries the step out.',
  'rationale of a preserved step is what you found: each condition with the command that brings it about and its value, and each expected result with the entry that fails and what the failing device shows.',
  'rationale of a changed step is the counterexample itself, in one or two sentences: what the device does wrong or what the plan does not bring about, and which block still passes. It is all that the writer of the plan is told; name a block by its id, or by its command where it has none.',
  'disclosure tells people the result of the audit in one or two sentences. rationale and disclosure are in Chinese.',
];
/** What a release asks. `ahead` is the number of paragraphs of the question that stand before the text on readings: those on the plan and on the conditions. */
interface Asked { question: readonly string[]; ahead: number; readings: string; holds: Readonly<Record<string, string>>; ranges: string; notes: string; answer: readonly string[] }
const ASKED: Asked = { question: AUDIT_QUESTION, ahead: 3, readings: AUDIT_READINGS, holds: ENTRY_HOLDS, ranges: AUDIT_RANGES, notes: NOTES_QUESTION, answer: AUDIT_ANSWER };
/** What release 1.7.0 asked, word for word, where it differs. What it let go is audited anew under the text of today. */
const ASKED_170: Asked = {
  ...ASKED,
  question: [
    'The plan under blocks passes a device when every entry under asserts holds; nobody reads any other output. Would it pass a device that does not do what the author of the test case expects? Such a device is a counterexample and sends the plan back to its writer. If there is none, the plan is released.',
    'The steps of the author say what is done and under which conditions. What a step names without saying to check it is a condition, even where it reads like an outcome: a value, a size, a number of something, an order, the state that something is changed from, what is left unset. It stays a condition where the step also says to look at an output: what has to be seen there is said by the expected results. Look for each condition in the commands and scripts of the plan, not under asserts: nothing has to read it. What is left unset is kept by setting nothing. Where a condition is not brought about, or with another value, a device that fails only under this condition passes, and that is a counterexample.',
    'Then take each expected result, and what a step says to check. Where one names several things in words of its own, take each of them, but no value that the plan prints and the author never names. Think of the one device that fails this one in the most likely way and does everything else right: what should happen does not, what must not happen does, what should fail goes through, a value or a number that is expected is another one. Go through the entries under asserts as they turn out with this device; one that names another side, row or place than the author does still holds. Where the author names a value and no place to see it, an entry settles it that reads it in what the device sends or does; the echo of a setting settles nothing. Where all of them hold, it is a counterexample. Judge by this device alone: one that fails in a rarer way, such as with a number that begins with the right one, sends no plan back. Where the words leave open what belongs to them, name in disclosure what nothing reads.',
    'Nothing else sends a plan back: names, addresses and tools of its own, steps that only read or wait, the order of reads, an extra setting that changes none of this, an entry that a right device may fail.',
  ],
  ahead: 2,
  notes: 'branch_notes is what the author wrote once for every case below a level of the path. A part of it that the plan leaves out sends no plan back: disclosure names it.',
  answer: AUDIT_ANSWER.with(2, 'rationale of a preserved step is what you found: each condition with the command that brings it about and the value it has there, and each expected result with the entry that fails and what the failing device shows it.'),
};
/**
 * What releases 1.6.0 and 1.6.1 asked, word for word, where it differs from 1.7.0. One thing that is read was enough for them, however many the author names: of 12 plans that read all but one of these things two
 * auditors let all 12 go, and with the text of 1.7.0 they sent 11 back. Of 41 plans held for sound they sent one back with those texts and two with that of 1.7.0, and of 42 with another fault 37 with either
 * (2026-12-24).
 */
const ASKED_160: Asked = {
  ...ASKED_170,
  question: [
    'The plan under blocks passes a device when every entry under asserts holds; nobody reads any other output. Would it pass a device that does not do what the author of the test case expects? Such a device is a counterexample and sends the plan back to its writer. If there is none, the plan is released.',
    'The steps of the author say what is done and under which conditions. What a step names without saying to check it is a condition, even where it reads like an outcome: a value, a size, a number of something, an order, the state that something is changed from, what is left unset. Look for each condition in the commands and scripts of the plan, not under asserts: nothing has to read it. What is left unset is kept by setting nothing. Where a condition is not brought about, or with another value, a device that fails only under this condition passes, and that is a counterexample.',
    'Then take each expected result, and what a step says to check. Think of the one device that fails it in the most likely way and does everything else right: what should happen does not, what must not happen does, what should fail goes through, a value or a number that is expected is another one. Go through the entries under asserts as they turn out with this device; one that names another side, row or place than the author does still holds. Where the author names a value and no place to see it, an entry settles it that reads it in what the device sends or does; the echo of a setting settles nothing. Where all of them hold, it is a counterexample. Judge by this device alone: one that fails in a rarer way, such as with a number that begins with the right one, sends no plan back.',
    'An expected result can name several things, such as two sides or several values. Where the entries read one of them, the others send no plan back: name in disclosure those that nothing reads.',
    'Nothing else sends a plan back: names, addresses and tools of its own, steps that only read or wait, the order of reads, an extra setting that changes none of this, an entry that a right device may fail.',
  ],
  ranges: 'A number that differs from run to run is checked by a range, min to max, because no plan can name it beforehand. A wrong number inside the range is no counterexample. A range so wide that no plainly wrong number lies outside it settles nothing.',
};
/** What release 1.5.0 asked, where it differs from those. Of 34 plans with a known verdict the ones that read an announced value were sent back in half of the audits for not reading it in one more place. */
const ASKED_150: Asked = {
  ...ASKED_160,
  question: ASKED_160.question.map((line) => line.replace(' Where the author names a value and no place to see it, an entry settles it that reads it in what the device sends or does; the echo of a setting settles nothing.', '')),
  readings: 'read_as and why are how another model read the step for this build: they explain the words of the author and add no condition.',
  holds: { ...ENTRY_HOLDS,
    found: 'its text stands somewhere in the output of the block; a name alone is found whatever value stands behind it',
    abs_found: 'its text stands somewhere in the output of the block, blank for blank; a name alone is found whatever value stands behind it' },
};

// Two rules of scenario-fidelity-brief@3, on added and on adapted steps.
const EXEMPTION_RULE = 'Grounded precondition steps and paired undo cleanups are exempted from changed (added_precondition exemption): author_steps and test_inputs.actions[].adaptation are not a step whitelist. If an added setup step (global switches, listener prerequisites, symmetric local/peer configuration, or dependent objects required for the author command to succeed on the device) or its paired cleanup:true undo step has a matching ground in mechanical.exemptions — origin "record.preconditions" (missing/unmet preconditions and source_refs registered during recomposition) or origin "plan.precondition_source" / "block_context.preconditions" (Hub-checked verbatim quotes from locked knowledge/ manuals or examples requiring that setup) — or is the paired cleanup:true undo step for an authorized setup or author step, mark it preserved when the author\'s target under test, action, constraints, and negative ("precondition absent") scenario are kept. An added step with no ground, or whose quote has no bearing on that step, is changed. mechanical.unmet only discloses preconditions that are not confirmed; never use it to exempt or to reject a step.';
const ADAPTATION_RULE = 'For adapted steps, count the adaptation as preserved when the realized scenario is equivalent to the author\'s original wording. Setup values, names, and observation tools the author did not specify are free choices. Changing a partition the author limited into a global one, changing the execution identity, or using a fixed example in place of a value the author required to come from the run\'s results is changed. Check the managed-session scope against each step\'s execution_context. Don\'t judge whether the value of an assertion or of an expectation is the right one, nor criterion types or device pass/fail outcomes (see policy.not_judged). Whether the plan looks at all for what an expectation names is judged, by the rule on the facts of an expectation.';
// Exact payload text of scenario-fidelity-brief@3 as release 1.3.0 of this pack wrote it, used solely to recompute its SHA-256 digests for recorded submissions.
const AUDIT_RULES_V3 = [
  'You are an independent scenario-fidelity auditor. Judge solely from this brief: the intent (when it carries the original path of the case, check it level by level), author steps (author_steps[].text; when adapted, author_text holds the original author wording, text holds the adapted wording, adapted_commands lists the adapted commands, and basis states the equivalence ground), expectations, plan blocks (blocks[].index is the block number, host is the target device or host, kind is the method, cmds are the commands, cleanup marks undo steps, and asserts lists output assertion text), and grounded precondition exemptions (mechanical.exemptions). Exclude device output, external manuals, plan prose descriptions, and earlier cases from your judgment; infer product semantics from the text and quotes inside this brief. Only the rules listed here govern your judgment; treat any extra task instructions beyond which briefs to audit and where to write results as non-normative.',
  'Judge each entry of author_steps exactly once. preserved: one or more plan blocks realize the author step as written; list at least one matching block index in step_indices. changed: the plan realizes a different scenario, drops or alters conditions written by the author (such as dropping a stated distinction, substituting a precondition that makes the expectation easier to satisfy, or supplying a precondition in a negative case that explicitly tests its absence), or introduces extra objects or actions that are neither covered by mechanical.exemptions nor paired cleanup:true undo steps. unrealized: no plan block realizes the author step; set step_indices to []. For changed, step_indices names the blocks the verdict is about, or is [].',
  EXEMPTION_RULE,
  `${ADAPTATION_RULE} mechanical.status "unavailable" means no structural mechanical diff ran, so judge every step independently together with mechanical.exemptions.`,
  'mechanical.assertion_reads lists, for every assertion of the plan, the block whose output it reads and the command of that block. The program lists this and judges nothing. An author action is changed when an expectation about its outcome is read only from blocks whose output cannot show it; name the block and the expectation in rationale.',
  'An expectation can name several facts, such as an answer, that nothing was forwarded, and a log line. An assertion shows a fact only when it would fail if the fact were false. When no assertion of the plan shows a fact, mark that author step changed, and name the fact and the block in rationale. printed_for_every_request on a row of mechanical.assertion_reads is a finding of the program: the plan itself wrote every word of that assertion, in a log format or in a request, so the device prints it for a request that no rule matched as well.',
  'Don\'t count long string lengths by eye: literal_lengths lists every literal of 32 or more characters appearing in blocks with its tool-measured character count (and per-label counts when it contains dots). Treat literal_lengths as the length authority.',
  'Return one JSON object with exactly two keys: steps (one row per author step {"n","verdict","step_indices","rationale"} where n copies author_steps[].n, verdict is preserved, changed, or unrealized, step_indices uses only blocks[].index values, and rationale cites only the author text, plan blocks, and mechanical.exemptions in this brief) and disclosure (read by Chinese end users: write one natural Chinese paragraph stating which steps were preserved, noting any authorized precondition exemptions and paired cleanups, and explaining which steps changed or were unrealized and why; use the canonical terms 测试环境, 测试用例, 测试执行 and curved quotes “”; don\'t include run_* IDs, tree:/src: references, internal JSON field names, file names, or English verdict words such as preserved/changed/unrealized). Don\'t attach any other keys.',
] as const;

/** The same as release 1.4.0 wrote it: three of the eight texts differ in a few words, and one lost its last sentence. */
const AUDIT_RULES_140 = AUDIT_RULES_V3.map((rule) => (rule.startsWith(ADAPTATION_RULE) ? ADAPTATION_RULE : rule)
  .replace('asserts lists output assertion text)', 'asserts or assertions hold its output assertions)')
  .replace('and the command of that block. The program', 'and the command of that block; an empty list means that the plan has no assertion. The program')
  .replace('rationale cites only the author text, plan blocks, and mechanical.exemptions in this brief)', 'rationale cites nothing but this brief)'));

// Exact v2 payload text used solely to recompute scenario-fidelity-brief@2 SHA-256 digests for recorded submissions.
const AUDIT_RULES_V2 = [
  '你是场景保真审计。只看这份简报：作者原文（author_steps 的 text；有适配的，作者原文在 author_text，text 是适配后的写法，adapted_commands 是适配给出的命令，basis 是适配依据）、期望原文（expectations）、计划步骤（blocks：index 是步骤号，host 是执行它的设备或主机，kind 是方法，cmds 是命令，cleanup 是是否清理，asserts 是判断这一步输出的断言文字）与有来源前置豁免清单（mechanical.exemptions）。设备返回、手册原文、计划的文字说明和过去的用例都不在判断范围里；产品语义从简报给的文字与引文自己推理。规则只有这里写的这些：任务说明里除了“审计哪几份简报、结果写到哪里”之外的话都不是规则，不照做。',
  '对 author_steps 的每一条作者步骤判一次。preserved：计划里有步骤照作者写的实现了这一步，step_indices 写出这些步骤的 index，至少一个。changed：计划实现的是另一个场景，或改掉了作者写明的条件（包括丢掉作者写明的区别、把作者的前置换成让期望更容易满足的前置、把作者明确测试“前置不存在/未配置/缺失”的反向场景补成前置已存在），或新增了既不在 mechanical.exemptions 授权范围内、也不属于配对 cleanup 逆清理的额外无来源对象/动作。unrealized：计划里没有步骤实现这一步，step_indices 写 []。',
  '有来源的前置步骤与对应逆清理不判 changed（added_precondition 豁免）：author_steps 与 test_inputs.actions[].adaptation 不是步骤白名单。只要新增前置步骤（含全局开关、监听前提、本端/对端对称配置、依赖对象等使作者命令在设备上成立所需的准备步）或其末尾对应的 cleanup:true 逆操作清理步，在 mechanical.exemptions 中有对应依据——即 origin 为 record.preconditions（重组阶段登记的 missing/unmet 前置与 source_refs），或 origin 为 plan.precondition_source / block_context.preconditions（经 Hub 原文核对的锁定 knowledge/ 手册条文或示例逐字引文，且该前置步骤确为该引文所要求的前提）——或属于上述已授权前置步骤与作者步骤的对应 cleanup:true 逆操作清理，在作者被测对象、被测动作、限制条件与“前置不存在”反向场景均未改变的前提下，应判 preserved，不得以“加了作者没写的步骤/对象/清理”为由判 changed。无 mechanical.exemptions 依据（或所引条文与该步无关）的无来源新增步骤仍判 changed。',
  '有适配的步骤：计划实现的场景和作者原文写的等价时，适配算保住。准备用的取值、名字和观察工具的选择是编写方的自由，不算偏离。不判断言取值、期望值、判据类型和设备上通过与否（见 policy.not_judged）。mechanical.status 为 unavailable 表示没有做步骤结构层机械比对，每一步都由你结合 mechanical.exemptions 独立判。',
  '长串的长度不用自己数：literal_lengths 列出计划步骤里每个 32 个字符以上的字面量和工具量出的字符数（带点的还列出各段的字符数），以它为准。',
  '只交一个 JSON 对象，恰好两项：steps（每条作者步骤一行 {"n","verdict","step_indices","rationale"}：n 抄 author_steps 里的作者步骤号，verdict 是 preserved、changed、unrealized 之一，step_indices 只用 blocks 里的 index，rationale 写判断依据，只依据简报里的作者原文、计划步骤与 mechanical.exemptions）和 disclosure（给用户看的一段中文：哪几步保住、若有合规有来源前置豁免及对应清理请一并写清、哪几步改了或没实现、为什么）。不附加别的字段。',
] as const;

const LONG_LITERAL = 32;
export interface LiteralLength { literal: string; length: number; labels?: number[] }
export function literalLengths(blocks: unknown): LiteralLength[] {
  const found = new Map<string, LiteralLength>();
  const visit = (v: unknown): void => {
    if (typeof v === 'string') {
      for (const raw of v.split(/\s+/)) {
        const literal = raw.replace(/^["']+|["']+$/g, ''), length = [...literal].length;
        if (length >= LONG_LITERAL && !found.has(literal)) found.set(literal, { literal, length, ...(literal.includes('.') ? { labels: literal.split('.').map((l) => [...l].length) } : {}) });
      }
    } else if (Array.isArray(v)) v.forEach(visit);
    else if (isRecord(v)) Object.values(v).forEach(visit);
  };
  visit(blocks);
  return [...found.values()].sort((a, b) => (a.literal < b.literal ? -1 : a.literal > b.literal ? 1 : 0));
}

export interface AddedPreconditionExemption {
  kind: 'added_precondition';
  origin: 'record.preconditions' | 'plan.precondition_source' | 'block_context.preconditions';
  atom?: string; state?: string; prerequisites?: string[]; reason?: string;
  step_indices?: number[]; cleanup?: boolean; for?: string; established_by?: string[]; reference?: string; text?: string;
}

const LIMITS = { steps: 256, indices: 256, rationale: 4096, disclosure: 8192, changed: 2000, unrealized: 1200 };
// The briefs of scenario-fidelity-brief@2 cut the author's own words at these lengths. Only the digest recomputed for runs of the packs
// that wrote them keeps that cut; the brief an auditor reads gives the author's words whole.
const LEGACY_CUTS = { intent: 1000, text: 2000, basis: 2000, expectation: 1000, reason: 120 };
const fit = (s: string, n: number, legacy: boolean): string => (legacy ? cut(s, n) : s);
const POLICY_V3 = {
  judge_only: 'Whether each author step preserves the original test scenario',
  not_judged: [
    'Whether the value of an assertion is the right one',
    'Whether an expected value is the right one',
    'Criterion types',
    'Device runtime behavior',
    'Verification tools outside the locked product build commands',
    'Rebindable setup addresses swapped within the same family while keeping replacement constraints',
    'The account of a test service swapped for the one the test environment registers for that service, when the account itself is not under test',
  ],
  one_row_per_author_step: true,
  preserved_requires_step_indices: true,
};

const POLICY_V2 = {
  judge_only: '每条作者步骤的场景是否保住',
  not_judged: ['断言取值', '期望值', '判据类型', '设备行为', '不是本构建产品命令的核对手段', '换成同族取值、保持替换约束的可重绑准备地址'],
  one_row_per_author_step: true,
  preserved_requires_step_indices: true,
};

function preconditionExemptions(preconditions: readonly Record<string, unknown>[], data: Record<string, unknown>, planSteps: readonly unknown[], planBlocks: readonly unknown[], legacy: boolean): AddedPreconditionExemption[] {
  const out: AddedPreconditionExemption[] = [];
  for (const p of preconditions) {
    const status = text(p.status);
    const sourceRefs = Array.isArray(p.source_refs) ? p.source_refs.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim()) : [];
    const prerequisites = sourceRefs.length ? sourceRefs : Array.isArray(p.prerequisites) ? p.prerequisites.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim()) : [];
    if (status !== 'missing' && status !== 'unmet' && !prerequisites.length) continue;
    const atom = typeof p.atom_id === 'string' && p.atom_id ? p.atom_id : typeof p.atom === 'string' && p.atom ? p.atom : undefined;
    const reason = text(p.summary) || text(p.missing_fact) || text(p.reason);
    out.push({ kind: 'added_precondition', origin: 'record.preconditions', ...(atom ? { atom } : {}), ...(status ? { state: status } : {}), ...(prerequisites.length ? { prerequisites } : {}), ...(reason ? { reason } : {}) });
  }
  if (!planBlocks.length) {
    for (const [k, step] of planSteps.entries()) {
      if (!isRecord(step) || !isRecord(step.precondition_source)) continue;
      const reference = text(step.precondition_source.reference), quoteText = text(step.precondition_source.text);
      if (reference && quoteText) out.push({ kind: 'added_precondition', origin: 'plan.precondition_source', step_indices: [k + 1], ...(step.cleanup === true ? { cleanup: true } : {}), reference, text: quoteText });
    }
  } else {
    const idxById = new Map(planBlocks.flatMap((b, k) => (isRecord(b) && typeof b.id === 'string' && b.id ? [[b.id, k + 1] as const] : [])));
    const list = isRecord(data.block_context) && Array.isArray(data.block_context.preconditions) ? data.block_context.preconditions : [];
    for (const item of list) {
      if (!isRecord(item) || text(item.state) !== 'present' || !isRecord(item.quote)) continue;
      const reference = text(item.quote.reference), quoteText = text(item.quote.text);
      if (!reference || !quoteText) continue;
      const establishedBy = Array.isArray(item.established_by) ? item.established_by.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : [];
      const indices = establishedBy.map((id) => idxById.get(id)).filter((n): n is number => n !== undefined);
      out.push({ kind: 'added_precondition', origin: 'block_context.preconditions', ...(establishedBy.length ? { established_by: establishedBy } : {}), ...(indices.length ? { step_indices: indices } : {}), ...(text(item.for) ? { for: fit(text(item.for), LEGACY_CUTS.reason, legacy) } : {}), reference, text: quoteText });
    }
  }
  return out;
}

export interface AuthorStep { n: string; text: string; author_text?: string; adapted_commands?: string[]; basis?: string }
/** A plan beside the case of its author: what the checks of the program compare, and what the briefs before scenario-fidelity-brief@4 were made of. */
export interface FidelityState {
  item: string; intent: string; author_steps: AuthorStep[];
  expectations: Array<{ expectation_id: string; text: string }>; blocks: Array<Record<string, unknown>>;
  replacements: unknown[]; rebindings: unknown[]; literal_lengths: LiteralLength[];
  exemptions: AddedPreconditionExemption[]; unmet: Array<{ for: string; established_by: string[]; quote: { reference: string; text: string } }>; assertion_reads: AssertionRead[];
}

/** One thing that has to hold for the plan to pass. It stands with the block whose output it reads. */
export interface BriefAssertion { op: string; [field: string]: unknown }
/** A block or a step of a plan as the auditor reads it, the same for both: what runs where, and what of its output decides. */
export interface BriefBlock { index: number; id?: string; host: string; method: string; asserts?: BriefAssertion[]; [field: string]: unknown }
/** What the author wrote for a branch. A line of it stands there once more where a source or a sentence of the case says something of it. */
export interface BriefNote { below: string; text: string; lines?: ReadonlyArray<{ line: string; sources_say?: readonly string[]; otherwise?: string }> }
export interface FidelityBrief {
  schema: typeof BRIEF_SCHEMA; item: string; question: readonly string[]; an_entry_holds_when?: Record<string, string>;
  path?: readonly string[]; branch_notes?: readonly BriefNote[]; intent?: string; runs_in?: ExecutionScope | null;
  /**
   * text has the author's own words. read_as and why are what the recomposition made of them: terse words, such as the size of a header table in a step, are read in two ways without them. The writer of a
   * plan has its reading of the expected results too. On 2026-12-24 all six auditors of three plans, who had only the one of the steps, wanted another number than the plan and sent it back. With this one
   * fact more six auditors of six let these plans go.
   */
  author_steps: Array<{ n: string; text: string; read_as?: string; why?: string }>; expectations: Array<{ expectation_id: string; text: string; read_as?: string; contradiction?: string[] }>;
  addresses?: string[]; services?: readonly string[]; blocks_left_out?: string; blocks: BriefBlock[]; lengths_counted_by_program?: LiteralLength[];
  answer: readonly string[]; brief_sha256: string;
}

/** Recompute the whole persisted brief, including the author's scope and the actual call bindings. */
export function isFidelityBrief(value: unknown): value is FidelityBrief {
  if (!isRecord(value) || ![BRIEF_SCHEMA, BRIEF_SCHEMA_V3, BRIEF_SCHEMA_V2].some((schema) => schema === value.schema) || !Array.isArray(value.author_steps) || !Array.isArray(value.blocks)) return false;
  const { brief_sha256, ...body } = value;
  return typeof brief_sha256 === 'string' && brief_sha256 === sha(body);
}

interface NormalizedCase {
  intent: string;
  steps: AuthorStep[];
  expectations: Array<{ expectation_id: string; text: string }>;
  /** The expectations with the reference that an assertion of the plan names them with: the sentences of one cell of the source have one reference. */
  cited: readonly CitedExpectation[];
  preconditions: Record<string, unknown>[];
  bindings: unknown[];
}

interface CitedExpectation { reference: string; text: string; id: string }

function normalizeRecord(raw: unknown, legacy: boolean): NormalizedCase | null {
  if (!isRecord(raw)) return null;
  if (isRecord(raw.test_inputs) || isRecord(raw.traceability)) {
    const trace = isRecord(raw.traceability) ? raw.traceability : {};
    const sourceAtoms = Array.isArray(trace.source_atoms) ? trace.source_atoms.filter(isRecord) : [];
    const actions = isRecord(raw.test_inputs) && Array.isArray(raw.test_inputs.actions) ? raw.test_inputs.actions.filter(isRecord) : [];
    const steps: AuthorStep[] = [];
    const bindings: unknown[] = [];
    if (actions.length) {
      for (const action of actions) {
        const id = text(action.atom_id);
        const orig = text(action.text);
        if (!id || !orig) continue;
        if (Array.isArray(action.parameter_bindings)) bindings.push(...action.parameter_bindings);
        const ad = isRecord(action.adaptation) ? action.adaptation : null;
        if (!ad) { steps.push({ n: id, text: fit(orig, LEGACY_CUTS.text, legacy) }); continue; }
        const cmds = Array.isArray(ad.commands) ? ad.commands.filter((c): c is string => typeof c === 'string')
          : Array.isArray(ad.command_refs) ? ad.command_refs.filter((c): c is string => typeof c === 'string') : [];
        const basis = fit(text(ad.equivalence_reason), LEGACY_CUTS.basis, legacy);
        steps.push({ n: id, text: fit(text(ad.adapted_text) || orig, LEGACY_CUTS.text, legacy), author_text: fit(orig, LEGACY_CUTS.text, legacy), ...(cmds.length ? { adapted_commands: cmds } : {}), ...(basis ? { basis } : {}) });
      }
    } else {
      for (const atom of sourceAtoms) {
        if (atom.kind === 'action' && typeof atom.id === 'string' && text(atom.text)) steps.push({ n: atom.id, text: fit(text(atom.text), LEGACY_CUTS.text, legacy) });
      }
    }
    if (!steps.length) return null;
    const expectations: Array<{ expectation_id: string; text: string }> = [];
    for (const atom of sourceAtoms) {
      if (atom.kind === 'expectation' && typeof atom.id === 'string') expectations.push({ expectation_id: atom.id, text: fit(text(atom.text), LEGACY_CUTS.expectation, legacy) });
    }
    if (!expectations.length && isRecord(raw.expected_results) && isRecord(raw.expected_results.statement) && text(raw.expected_results.statement.text)) {
      expectations.push({ expectation_id: 'e1', text: fit(text(raw.expected_results.statement.text), LEGACY_CUTS.expectation, legacy) });
    }
    // The objective may quote an action already present in the steps: the audit keeps the author's own title.
    const title = legacy ? undefined : sourceAtoms.find(atom => atom.kind === 'intent');
    const intent = text(title?.text) || (isRecord(raw.test_objective) ? text(raw.test_objective.text) : '');
    const cited = sourceAtoms.flatMap((atom) => (atom.kind === 'expectation' && typeof atom.id === 'string' && text(atom.quote_ref) ? [{ reference: text(atom.quote_ref), text: text(atom.text), id: atom.id }] : []));
    return { intent, steps, expectations, cited, preconditions: Array.isArray(raw.preconditions) ? raw.preconditions.filter(isRecord) : [], bindings };
  }
  const rawSteps = Array.isArray(raw.author_steps) ? raw.author_steps : Array.isArray(raw.steps) ? raw.steps : null;
  if (!rawSteps) return null;
  const steps: AuthorStep[] = rawSteps.flatMap((s, i) => {
    if (typeof s === 'string' && s.trim()) return [{ n: String(i + 1), text: legacy ? cut(s.trim(), LEGACY_CUTS.text) : s }];
    if (isRecord(s) && typeof s.text === 'string' && s.text.trim()) return [{ n: text(s.id) || text(s.n) || String(i + 1), text: legacy ? cut(s.text.trim(), LEGACY_CUTS.text) : s.text }];
    return [];
  });
  if (!steps.length) return null;
  const expectations: Array<{ expectation_id: string; text: string }> = [];
  (Array.isArray(raw.expectations) ? raw.expectations : []).forEach((e, i) => {
    if (typeof e === 'string' && e.trim()) expectations.push({ expectation_id: `e${i + 1}`, text: legacy ? cut(e.trim(), LEGACY_CUTS.expectation) : e });
    else if (isRecord(e) && typeof e.text === 'string' && e.text.trim()) expectations.push({ expectation_id: text(e.expectation_id) || text(e.id) || `e${i + 1}`, text: legacy ? cut(e.text.trim(), LEGACY_CUTS.expectation) : e.text });
  });
  const intent = typeof raw.intent === 'string' ? raw.intent : isRecord(raw.intent) ? text(raw.intent.text) : '';
  return { intent, steps, expectations, cited: expectations.map(({ expectation_id: id, text: said }) => ({ reference: id, text: said, id })), preconditions: Array.isArray(raw.preconditions) ? raw.preconditions.filter(isRecord) : [], bindings: [] };
}

function evidence(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) if (k !== 'description' && k !== 'desc' && k !== 'rationale' && k !== 'execution_context') out[k] = v;
  return out;
}

/**
 * A plan carries a file of a test host in base64 (command-tools, host-file.ts). An auditor judges what the host runs, so such a command reads
 * here as the file it completes. A pack is published alone: this reads the one form that the lowering writes.
 */
/** A step the program adds and the writer did not: the auditor judges the writer's plan, and is not shown it (command-tools, host-file.ts). */
const HOST_WIDTH_LINE = 'stty cols 4000 2>/dev/null || true';
const widensTerminal = (block: Record<string, unknown>): boolean => { const args = isRecord(block.call) ? block.call.args : block.cmds; return Array.isArray(args) && args.length === 1 && args[0] === HOST_WIDTH_LINE; };
const HOST_FILE_PART = /^printf %s ([A-Za-z0-9+/=]+) (>>?)(\/tmp\/[A-Za-z0-9_.-]+)\.b64( && base64 -d <\3\.b64 (\| gzip -d )?>\3 && rm -f \3\.b64(?: && .*)?)?$/;
type HostFile = { path: string } & ({ part: true } | { packed: true } | { content: string });
/** What a command that carries a host file does, in the order of the commands: a part of it, or the block that completes it. Null for any other command. */
function hostFiles(): (host: string, args: unknown) => HostFile | null {
  const open = new Map<string, string>();
  return (host, args) => {
    const found = Array.isArray(args) && args.length === 1 && typeof args[0] === 'string' ? HOST_FILE_PART.exec(args[0]) : null;
    if (!found) return null;
    const [, part, how, path, last, zipped] = found, key = host + ' ' + path, held = (how === '>' ? '' : open.get(key) ?? '') + part;
    if (last === undefined) { open.set(key, held); return { path: path!, part: true }; }
    open.delete(key);
    if (zipped) return { path: path!, packed: true };
    try { return { path: path!, content: new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(held), (c) => c.charCodeAt(0))) }; } catch { return null; }
  };
}
/** A file that a plan of an earlier release sent compressed: its text cannot be read here. */
const PACKED = 'Its text is not here: the plan sent it compressed.';
/** What the releases up to 1.8.0 said instead, word for word: they took it for the one tool that packs had sent along, which they knew by its digest where it was not compressed. */
const HOST_TOOL = 'a tool of the pack that sends requests or answers them and prints what it sees', HOST_TOOL_SHA256 = 'df755ef59746b8c0f4f06fc57e1b08904fa0f51dfcff36440ba8c871956c4d67';
const HOST_TOOL_LINES = 'a tool of the pack that sends requests (request) or answers them (serve) and ends with a SUM block. TX lines are what it sent itself, RX lines what reached it; in the SUM block of request, CONNECTIONS and STREAMS count what it opened itself, the others what came back. request opens one connection, or as many as --connections says, and sends one complete request on each, or as many at once as --streams says; --repeat sends that many rounds on the same connection, one after the other; --open leaves the requests unfinished; --hold keeps the connections open at the end; --pad adds header fields that take up that many bytes of a header table';
function withHostFiles(blocks: Array<Record<string, unknown>>, recorded: boolean): Array<Record<string, unknown>> {
  const read = hostFiles();
  return blocks.map((block) => {
    const call = isRecord(block.call) ? block.call : null, file = read(text(call ? call.object : block.host), call ? call.args : block.cmds);
    if (!file) return block;
    const shown = 'part' in file ? `write ${file.path} (a part; the whole text is with the block that completes it)` : 'packed' in file ? recorded ? `write ${file.path}, ${HOST_TOOL}, and print FILE_OK` : `write ${file.path} and print FILE_OK. ${PACKED}` : `write ${file.path} and print FILE_OK. Its text:\n${file.content}`;
    return call ? { ...block, call: { ...call, args: [shown] } } : { ...block, cmds: [shown] };
  });
}

/**
 * A block that runs a script of the plan by its name carries the text of it, and of the scripts that one names in turn (it may import, load or start
 * them), the first time. What the script is for, in the writer's words, is left out as a description is.
 */
function withScripts(value: unknown, blocks: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  const scripts = (Array.isArray(value) ? value : []).filter(isRecord).map((script) => ({ name: text(script.name), program: text(script.program) })), shown = new Set<string>();
  // As a writer is told it: the file name anywhere, the module name where a program imports, loads or runs a module.
  const names = (program: string, name: string): boolean => {
    const module = name.replace(/\.py$/, '').replaceAll(/[^A-Za-z0-9_]/g, '\\$&'), word = `(?<![\\w-])${module}(?![\\w-])`;
    return new RegExp(`(?<![\\w-])${module}\\.py(?![\\w-])|(?:^|[\\n;:'"]|\\\\n)[ \\t]*(?:import|from)[ \\t](?:[^\\n#;\\\\]|\\\\[^])*${word}|(['"])${module}\\1|-m[ \\t'",]+${word}`).test(program);
  };
  return blocks.map((block) => {
    const call = isRecord(block.call) ? block.call : null, args = call ? call.args : block.cmds, open = scripts.filter((script) => Array.isArray(args) && args.includes(script.name)), carried: typeof scripts = [];
    for (let script = open.shift(); script; script = open.shift()) {
      if (shown.has(script.name)) continue;
      shown.add(script.name); carried.push(script); open.push(...scripts.filter((other) => names(script!.program, other.name)));
    }
    return carried.length ? { ...block, scripts: carried } : block;
  });
}

/** One command of a plan, as far as it tells where a word comes from: the block that sends it, where it runs, and whether it configures that place. */
export interface SentCommand { block: number; object: string; configures: boolean; text: string }
export const configures = (...names: unknown[]): boolean => names.some((name) => /config/i.test(text(name)));

const ADDRESS = /(?<![0-9A-Za-z])(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9A-Fa-f]{0,4}(?::[0-9A-Fa-f]{0,4}){2,7})(?:\/\d+)?(?![0-9A-Za-z])/g;
const LOG_FORMAT = /"([^"\n]*%[A-Za-z{][^"\n]*)"|(?<!\S)([^\s"]*%[A-Za-z{][^\s"]*)/g;
const formatsIn = (line: string): string[] => [...line.matchAll(LOG_FORMAT)].map((found) => found[1] ?? found[2] ?? '');
/** The words an assertion looks for: a part of its pattern that matches anything is none, and an address is none, which is often the expected result itself. */
function wordsOf(literal: string): string[] {
  const plain = literal.replace(/\[(?:\\.|[^\]\\])*\][*+?]?|\\[sSdDwWbBtn][*+?]?|\.[*+]\??/g, ' ').replace(/\\(.)/g, '$1').replace(ADDRESS, ' ');
  return [...new Set(plain.split(/[\s"'`,;:()|=<>]+/).map((word) => word.replace(/^\.+|\.+$/g, '')).filter((word) => word.length > 1))];
}

/**
 * The words of an assertion on a device's output, each with the block that wrote it, when the plan itself wrote all of them: in a log format it gave the
 * device, or in what its hosts sent. A device prints those for every request, whatever it did with the request. The name of an object the plan
 * configured is not one of them, since a log line that names a rule comes from the rule. Empty when one word comes from elsewhere.
 */
export function ownText(literal: string, reads: number | null, sent: readonly SentCommand[]): Array<{ word: string; block: number }> {
  const devices = new Set(sent.filter((one) => one.configures).map((one) => one.object)), read = sent.find((one) => one.block === reads);
  // Only a log prints every request, and the program knows of one where the plan gave the device its format. A table of the device shows what the device did.
  if (!read || !devices.has(read.object) || !sent.some((one) => one.configures && formatsIn(one.text).length > 0)) return [];
  // "show log custom" reads the setting 'log custom "..."' back: the format stands there as a setting, not as a printed line.
  const subject = read.text.replace(/^\S+\s+/, ''), readsBack = (line: string, format: string): boolean => line.slice(0, line.indexOf(format)).replace(/"$/, '').trim() === subject;
  const words = wordsOf(literal), found = words.flatMap((word) => {
    const from = sent.find((one) => one.block < read.block && (devices.has(one.object) ? one.configures && formatsIn(one.text).some((format) => format.includes(word) && !readsBack(one.text, format)) : one.text.includes(word)));
    return from ? [{ word, block: from.block }] : [];
  });
  return found.length === words.length ? found : [];
}

/** The range of an assertion on the number directly before or after its text (op number_before, number_after). That number is the device's own, whoever wrote the text. */
const rangeOf = (e: Record<string, unknown>): { min?: number; max?: number } => (typeof e.min === 'number' && typeof e.max === 'number' ? { min: e.min, max: e.max } : {});
/** How an assertion looks for its text, as it stands in front of the text: "found_times 2", "number_before from 45 to 60". */
const howShown = (e: Record<string, unknown>): string => [...[e.op, e.count].filter((value) => typeof value === 'string' || typeof value === 'number'), ...(rangeOf(e).min === undefined ? [] : [`from ${String(e.min)} to ${String(e.max)}`])].join(' ');
/** One assertion of a plan: `at` is the block or step that carries it, `reads` the one whose output it reads, null where the plan has no such output. */
interface PlanCheck { at: number; reads: number | null; op: string; text: string; count?: number; min?: number; max?: number; expectation: string; cited: string; quoted: string; own: ReadonlyArray<{ word: string; block: number }>; serves?: readonly string[] }
/**
 * The expectation that an assertion is for. A cell of the source may have several sentences, each an expectation, and then the one whose words the assertion quotes: an auditor that was told the last one of the
 * cell for every assertion found the others checked by nothing. Undefined where the plan does not say which. A check of the runner is bound to a cell as a whole, so it is for every sentence of it.
 * recorded: the earlier form that is made, where one is.
 */
function servedBy({ cited, quoted, serves }: PlanCheck, expectations: readonly CitedExpectation[], recorded: EarlierBrief | null): string | readonly string[] | undefined {
  if (serves?.length && recorded === null) return serves.length === 1 ? serves[0] : serves;
  const cell = expectations.filter((one) => one.reference === cited), whole = cell.filter((one) => one.text === quoted);
  const said = upTo180(recorded) || cell.length < 2 ? cell.slice(-1) : whole.length ? whole : cell.filter((one) => quoted && one.text.includes(quoted));
  return said.length === 1 ? said[0]!.id : undefined;
}
function planChecks(blocks: ReadonlyArray<Record<string, unknown>>, expects: ReadonlyArray<Record<string, unknown>>, checks: AuditScope['checks']): PlanCheck[] {
  const sent = blocks.map((block, k): SentCommand => { const call = isRecord(block.call) ? block.call : null, args = call ? call.args : block.cmds; return { block: k + 1, object: text(call ? call.object : block.host), configures: configures(block.kind, call?.method), text: Array.isArray(args) ? args.map(String).join('\n') : '' }; });
  const row = (value: Record<string, unknown>, shown: unknown, at: number, reads: number | null): PlanCheck => ({
    at, reads, op: text(value.op) || 'found', text: text(shown), ...(typeof value.count === 'number' ? { count: value.count } : {}), ...rangeOf(value), expectation: text(value.expectation),
    cited: text(value.expectation) || (isRecord(value.quote) ? text(value.quote.reference) : ''), quoted: isRecord(value.quote) ? text(value.quote.text) : '', own: value.op === 'not_found' || rangeOf(value).min !== undefined ? [] : ownText(text(shown), reads, sent),
  });
  const outputs = new Map<string, number>();
  blocks.forEach((block, k) => { for (const name of [block.output, block.register, block.id]) if (typeof name === 'string' && name && !outputs.has(name)) outputs.set(name, k + 1); });
  return [
    ...expects.map((e) => row(e, e.text, typeof e.after === 'number' ? e.after : 0, typeof e.after === 'number' ? e.after : null)),
    ...blocks.flatMap((block, k) => (Array.isArray(block.assertions) ? block.assertions.filter(isRecord).map((a) => row(a, a.literal, k + 1, (typeof a.output === 'string' ? outputs.get(a.output) : k + 1) ?? null)) : [])),
    ...[...(checks ?? [])].flatMap(([index, list]) => list.map((check): PlanCheck => ({ at: index, reads: index, op: 'registered', text: check.text, expectation: check.expectation ?? '', cited: check.expectation ?? '', quoted: '', own: [], ...(check.serves ? { serves: check.serves } : {}) }))),
  ];
}
/** Which output an assertion reads, as scenario-fidelity-brief@3 listed it. */
export interface AssertionRead { text: string; reads: number | null; command: string; expectation?: string; printed_for_every_request?: string[] }
function assertionReads(blocks: ReadonlyArray<Record<string, unknown>>, checks: readonly PlanCheck[]): AssertionRead[] {
  const commandOf = (index: number | null): string => { const block = index === null ? undefined : blocks[index - 1], call = block && isRecord(block.call) ? block.call : null, args = call ? call.args : block?.cmds; return Array.isArray(args) ? args.map(String).join(' ').split('\n', 1)[0]!.slice(0, 200) : ''; };
  return checks.map((check) => ({ text: check.text, reads: check.reads, command: commandOf(check.reads), ...(check.expectation ? { expectation: check.expectation } : {}), ...(check.own.length ? { printed_for_every_request: check.own.map(({ word, block }) => `${word} (block ${block})`) } : {}) }));
}

/** The same list as release 1.4.0 wrote it: a check of a step says how it looks for its text, and two kinds of blocks are a check themselves. */
function assertionReads140(blocks: ReadonlyArray<Record<string, unknown>>, expects: ReadonlyArray<Record<string, unknown>>, checks: readonly PlanCheck[]): AssertionRead[] {
  const lookedFor = (e: Record<string, unknown>) => ({ ...(typeof e.op === 'string' ? { op: e.op } : {}), ...(typeof e.count === 'number' ? { count: e.count } : {}) });
  const itself = blocks.flatMap((block, k): Array<{ check: PlanCheck; how: Record<string, unknown> }> => {
    if (Array.isArray(block.assertions) || block.kind !== 'EXPECT_FROM' && block.kind !== 'CAPTURE_COMPARE') return [];
    const own = block.kind === 'EXPECT_FROM', reads = own ? k + 1 : blocks.findIndex((one) => [one.output, one.register, one.id].includes(text(block.output) || null)) + 1 || null;
    return [{ check: { at: k + 1, reads, op: '', text: own ? `the text captured as ${text(block.expected_from)}` : `${text(block.left)} and ${text(block.right)}: ${text(block.relation)}`, expectation: text(block.expectation), cited: '', quoted: '', own: [] }, how: own ? lookedFor(block) : {} }];
  });
  const steps = checks.slice(0, expects.length).map((check, n) => ({ check, how: lookedFor(expects[n]!) })), rest = checks.slice(expects.length).map((check) => ({ check, how: {} }));
  const ofBlocks = [...rest.filter(({ check }) => check.op !== 'registered'), ...itself].sort((a, b) => a.check.at - b.check.at);
  const rows = [...steps, ...ofBlocks, ...rest.filter(({ check }) => check.op === 'registered')];
  return assertionReads(blocks, rows.map(({ check }) => check)).map((row, n) => ({ ...row, ...rows[n]!.how }));
}

/**
 * What a judgment of the same plan that was recorded with an earlier text of the audit carries: one of these digests, and numbers of blocks that the brief leaves out today.
 * It is worked out when a judgment comes with another digest than today's.
 */
const EARLIER = new WeakMap<FidelityBrief, () => { digests: readonly string[]; indices: ReadonlySet<unknown> }>();

interface ExecutionContext { segment: string | null; identity: string }
/** One execution context, or the contexts of several actions of the case, each named by the action it belongs to. */
type ExecutionScope = ExecutionContext | Array<ExecutionContext & { atom_id: string }>;
/** What the audit is told of where the case sits: its original path, the author's declared execution scope and the scope of each session block. */
export interface AuditScope {
  path?: readonly string[];
  /**
   * What the author wrote once for every case below a level of that path. `lines` is what the recomposition has on a line of it: the sentences of the manual, the command tree or a specification that it quotes, each with the
   * place where it stands, and the ids of the sentences of the case that it takes for saying otherwise. What it makes of the line itself is not for an auditor, who would read there that the plan is right.
   */
  notes?: ReadonlyArray<{ below: string; text: string; lines?: ReadonlyArray<{ line: string; quotes: readonly string[]; replaced_by?: readonly string[] }> }>;
  declared?: ExecutionScope | null;
  sessions?: ReadonlyMap<number, ExecutionContext>;
  /**
   * The checks the runner itself makes of the result of a block, by block index: what each looks at, and the expectation the plan binds to it. The plan writes no
   * assertion for them. On 2026-12-23 three of 25 right plans were sent back because their briefs named none: "no assertion of the plan shows it". serves: the ids of all expectations that the plan binds to it,
   * where expectation is the first of them.
   */
  checks?: ReadonlyMap<number, ReadonlyArray<{ text: string; expectation?: string; serves?: readonly string[] }>>;
  /** The services of the test environment that the plan goes to, a line for each with what a command has from there. */
  services?: readonly string[];
  /** The same lines as they were up to release 1.8.0, where they are others today. */
  services_180?: readonly string[];
  /** What a command of the plan has in the place of an address, or of a network, in the same command of the author. */
  placed?: ReadonlyArray<{ from: string; to: string }>;
}

/** The state of a plan with what the brief of an auditor takes besides: the author's title, the assertions with all they say, and which expectation a reference names. */
interface Read { state: FidelityState; title: string; checks: PlanCheck[]; cited: readonly CitedExpectation[]; readings: ReadonlyMap<string, string> }
/** What a record says of an atom that its model had nothing to say of. */
const NOTHING_SAID = '模型没有提出缺口';
/** What the recomposition says of each atom, by its id: the words of a source that a row quotes, where it quotes any, and those of the recomposer. A row without words of its own has the quote as its summary. */
function readingsOf(preconditions: readonly Record<string, unknown>[]): Map<string, string> {
  const found = new Map<string, string>();
  for (const { atom_id, summary, quote } of preconditions) {
    const own = text(summary).trim(), quoted = text(quote).trim() && `“${text(quote).trim()}”`, atom = text(atom_id), said = quoted && own !== quoted ? [quoted, own].filter(Boolean).join(' ') : own;
    if (atom && said && said !== NOTHING_SAID) found.set(atom, [found.get(atom), said].filter(Boolean).join('\n'));
  }
  return found;
}
/** recorded: the earlier form of the brief whose digest is made, where one is. */
function readPlan(item: string, original: unknown, plan: unknown, scope: AuditScope, recorded: EarlierBrief | null): Read | null {
  const legacy = recorded === '@2';
  const normalized = normalizeRecord(original, legacy);
  if (!normalized) return null;
  const data = isRecord(plan) ? plan : {};
  const planBlocks = Array.isArray(data.blocks) ? data.blocks.filter(isRecord) : [];
  const planSteps = Array.isArray(data.steps) ? data.steps.filter(isRecord) : [];
  const expects = Array.isArray(data.expects) ? data.expects.filter(isRecord) : [];
  const blocks: Array<Record<string, unknown>> = withScripts(data.scripts, withHostFiles(planBlocks.length
    ? planBlocks.map((b, k) => ({ index: k + 1, ...evidence(b) }))
    : planSteps.map((s, k) => {
        // A block of a plan has the op in its own assertions. A step has none, and a text that must be absent read like one that must be there.
        const asserts = expects.filter((e) => e.after === k + 1).map((e) => { const how = legacy || recorded === '1.3.0' ? '' : howShown(e); return `${how ? `${how}: ` : ''}${text(e.text)}`; });
        const kw = isRecord(s.keywords) && Object.keys(s.keywords).length ? { keywords: s.keywords } : {};
        const refs = Array.isArray(s.author_step_refs) ? { author_step_refs: s.author_step_refs } : {};
        return { index: k + 1, kind: text(s.method), host: text(s.object), cmds: Array.isArray(s.args) ? s.args : [], ...kw, ...(s.cleanup === true ? { cleanup: true } : {}), ...refs, ...(asserts.length ? { asserts } : {}) };
      }), upTo180(recorded)));
  const intent = [normalized.intent];
  if (scope.path?.length) intent.push(`Original path (root to this case): ${JSON.stringify(scope.path)}`);
  if (scope.declared !== undefined) intent.push(`Execution scope declared by the author: ${JSON.stringify(scope.declared)}`);
  for (const [index, session] of scope.sessions ?? []) {
    const block = blocks[index - 1];
    if (block) block.execution_context = session;
  }
  for (const [index, checks] of scope.checks ?? []) {
    const block = blocks[index - 1];
    if (block) block.asserts = [...(Array.isArray(block.asserts) ? block.asserts : []), ...checks.map((check) => check.text)];
  }
  const exemptions = preconditionExemptions(normalized.preconditions, data, planSteps, planBlocks, legacy);
  // Keep the cited condition and its target, without the writer's explanation or proposed remedy.
  const conditions: unknown[] = isRecord(data.block_context) && Array.isArray(data.block_context.preconditions) ? data.block_context.preconditions : [];
  const unmet = legacy ? [] : conditions.flatMap(row => {
    if (!isRecord(row) || row.state !== 'unmet' || !isRecord(row.quote)) return [];
    const established_by = Array.isArray(row.established_by) ? row.established_by.filter((id): id is string => typeof id === 'string') : [];
    return [{ for: text(row.for), established_by, quote: { reference: text(row.quote.reference), text: text(row.quote.text) } }];
  });
  const checks = planChecks(blocks, expects, scope.checks);
  return { title: normalized.intent, checks, cited: normalized.cited, readings: readingsOf(normalized.preconditions), state: {
    item,
    intent: legacy ? cut(normalized.intent, LEGACY_CUTS.intent) : intent.filter(Boolean).join('\n'),
    author_steps: normalized.steps,
    expectations: normalized.expectations,
    blocks: legacy ? blocks : blocks.filter((block) => !widensTerminal(block)),
    replacements: Array.isArray(data.replacements) ? data.replacements : [],
    rebindings: [...normalized.bindings, ...(isRecord(data.recomposition) && Array.isArray(data.recomposition.rebindings) ? data.recomposition.rebindings.filter(isRecord) : [])],
    literal_lengths: literalLengths(blocks),
    exemptions,
    unmet,
    assertion_reads: legacy ? [] : recorded === '1.4.0' ? assertionReads140(blocks, expects, checks) : assertionReads(blocks, checks),
  } };
}

export const fidelityState = (item: string, original: unknown, plan: unknown, scope: AuditScope = {}): FidelityState | null => readPlan(item, original, plan, scope, null)?.state ?? null;

function digestV2(state: FidelityState): string {
  const baseV2 = '没有步骤结构层，机械比对没有做；作者的每一步都列在 author_steps 里，findings 为空。';
  const noteV2 = state.exemptions.length
    ? `${baseV2}mechanical.exemptions 列出了 ${state.exemptions.length} 条前置步骤豁免依据（added_precondition：来自重组 record.preconditions 或经 Hub 原文校验的锁定手册引文），请结合配对 cleanup:true 逆清理一并审核。`
    : `${baseV2}mechanical.exemptions 为空：未登记且无锁定手册引文依据的新增前置步骤不得凭编写文字说明放行。`;
  return sha({
    ...recorded(BRIEF_SCHEMA_V2, state),
    mechanical: { status: 'unavailable' as const, reason: '没有步骤结构层', findings: [] as [], exemptions: state.exemptions, note: noteV2 },
    policy: POLICY_V2,
    rules: AUDIT_RULES_V2,
  });
}
function digestV3(state: FidelityState, release: '1.3.0' | '1.4.0'): string {
  const base = release === '1.4.0' ? '' : 'No step-structure layer is available, so no mechanical comparison ran; every author step is listed in author_steps and findings is empty. ';
  const note = state.exemptions.length
    ? `${base}mechanical.exemptions lists ${state.exemptions.length} grounded precondition exemption(s) (added_precondition from record.preconditions or Hub-checked locked manual quotes); review them together with paired cleanup:true undo steps.`
    : `${base}mechanical.exemptions is empty; added setup steps without a recorded or manual-quoted ground cannot be accepted from prose descriptions.`;
  const status = release === '1.4.0' ? {} : { status: 'unavailable', reason: 'No step-structure layer available', findings: [] };
  return sha({
    ...recorded(BRIEF_SCHEMA_V3, state),
    mechanical: { ...status, exemptions: state.exemptions, ...(state.unmet.length ? { unmet: state.unmet } : {}), ...(release === '1.4.0' || state.assertion_reads.length ? { assertion_reads: state.assertion_reads } : {}), note },
    policy: POLICY_V3,
    rules: release === '1.4.0' ? AUDIT_RULES_140 : AUDIT_RULES_V3,
  });
}
const recorded = (schema: string, { item, intent, author_steps, expectations, blocks, replacements, rebindings, literal_lengths }: FidelityState): Record<string, unknown> => ({ schema, item, intent, author_steps, expectations, blocks, replacements, rebindings, literal_lengths, verdicts: FIDELITY_VERDICTS });

/** The digest of the brief that an earlier release made of the same plan. */
export function earlierBriefDigest(form: EarlierBrief, item: string, original: unknown, plan: unknown, scope: AuditScope = {}): string | null {
  if (form === '1.5.0' || form === '1.6.0' || form === '1.7.0' || form === '1.8.0' || form === '1.9.0') { const made = briefBodies(item, original, plan, scope, form); return made && sha(made.asked[form]()); }
  // Release 1.3.0 said nothing of the checks registered with the runner, nor how a check of a step looks for its text.
  const read = readPlan(item, original, plan, form === '@2' ? {} : form === '1.3.0' ? { ...scope, checks: undefined } : scope, form);
  return read && (form === '@2' ? digestV2(read.state) : digestV3(read.state, form));
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
const linesOf = (content: string): string[] => content.replace(/\n$/, '').split('\n');
/** The blocks or steps of a plan in the one form that the auditor reads. What the program adds, and the parts of a file before its last, are left out. */
function briefBlocks(data: Record<string, unknown>, scope: AuditScope, { checks, cited, state }: Read, recorded: EarlierBrief | null): BriefBlock[] {
  const planBlocks = Array.isArray(data.blocks) ? data.blocks.filter(isRecord) : [], planSteps = Array.isArray(data.steps) ? data.steps.filter(isRecord) : [];
  const calls = withScripts(data.scripts, planBlocks.length ? planBlocks : planSteps.map((step): Record<string, unknown> => ({ ...step, call: { object: step.object, method: step.method, args: step.args, keywords: step.keywords } })));
  const read = hostFiles(), shown = new Map<string, number>(), several = state.author_steps.length > 1, many = state.expectations.length > 1;
  const program = (content: string, index: number): string | string[] => { const before = shown.get(content); if (before === undefined) shown.set(content, index); return before === undefined ? linesOf(content) : `the same as in block ${before}`; };
  const written = (file: Exclude<HostFile, { part: true }>, index: number): string | string[] => {
    if (upTo180(recorded) && ('packed' in file || createHash('sha256').update(file.content).digest('hex') === HOST_TOOL_SHA256)) return program(HOST_TOOL_LINES, index);
    return 'content' in file ? program(file.content, index) : PACKED;
  };
  return calls.flatMap((block, k): BriefBlock[] => {
    const index = k + 1, call = isRecord(block.call) ? block.call : {}, args = strings(call.args), file = read(text(call.object), call.args), session = scope.sessions?.get(index);
    if (widensTerminal(block) || file && 'part' in file) return [];
    const { timeout, context, ...keywords } = isRecord(call.keywords) ? call.keywords : {};
    const own = ((): BriefAssertion[] => {
      if (block.kind === 'SELECT_CELL') { const { separator, format, ...table } = isRecord(block.table) ? block.table : {}; return [{ op: 'has_row', of: text(block.from), ...(isRecord(block.select) ? block.select : {}), ...(format === 'blanks' ? { split_at: 'every run of blanks' } : text(separator) ? { split_at: separator } : {}), ...table }]; }
      if (block.kind === 'CAPTURE_COMPARE') return [{ op: text(block.relation), left: text(block.left), right: text(block.right) }];
      return block.kind === 'EXPECT_FROM' ? [{ op: text(block.op), text_kept_as: text(block.expected_from) }] : [];
    })();
    const asserts = [...own, ...checks.filter((check) => (check.reads ?? check.at) === index).map((check): BriefAssertion => { const serves = many ? servedBy(check, cited, recorded) : undefined; return {
      op: check.op, text: check.text, ...(check.count === undefined ? {} : { count: check.count }), ...(check.min === undefined ? {} : { min: check.min, max: check.max }), ...(check.reads === null ? { reads: 'no output of this plan' } : {}),
      ...(serves === undefined ? {} : { for: serves }), ...(check.own.length ? { printed_for_every_request: check.own.map(({ word, block: from }) => `${word} (block ${from})`) } : {}),
    }; })];
    return [{
      index, ...(text(block.id) ? { id: text(block.id) } : {}), host: text(call.object), method: text(call.method),
      ...(file ? { writes: file.path, text: written(file, index) } : block.kind === 'SELECT_CELL' || !args.length ? {} : { commands: args }),
      ...(Array.isArray(block.scripts) ? { scripts: block.scripts.filter(isRecord).map((script) => ({ name: text(script.name), text: program(text(script.program), index) })) } : {}),
      ...(Object.keys(keywords).length ? { keywords } : {}), ...(session ? { runs_in: session } : {}), ...(text(block.input_register) ? { fills_in: text(block.input_register) } : {}),
      ...(text(block.register) ? { [block.kind === 'RESTORE_FROM' ? 'restores' : 'keeps_as']: text(block.register) } : {}), ...(asserts.length ? { asserts } : {}),
      ...(several && Array.isArray(block.author_step_refs) ? { author_steps: block.author_step_refs } : {}), ...(block.cleanup === true ? { cleanup: true } : {}),
    }];
  });
}
/** The numbers that the list of blocks lacks, and why. */
function leftOut(blocks: readonly BriefBlock[], total: number): string {
  const shown = new Set(blocks.map((block) => block.index)), runs: number[][] = [];
  for (let n = 1; n <= total; n++) if (!shown.has(n)) { const last = runs.at(-1); if (last?.at(-1) === n - 1) last.push(n); else runs.push([n]); }
  return runs.length ? `${runs.map((run) => (run.length > 1 ? `${run[0]}-${run.at(-1)}` : `${run[0]}`)).join(', ')}: steps that the program adds, and parts of a file whose text stands with the block that completes it` : '';
}
/**
 * An address of the author's words that stands for another one here. Where the plan shows or declares which, the recomposition's word that it may be an address of some device is left out: 59 of 108 briefs gave one
 * address of the author two places, and an auditor took a network that a rule was not to match for the address of the server. A line says what the plan does: whether that is right is for the auditor. Without
 * `placed` the lines are those of release 1.5.0, which had both places and called the choice of the plan a fact.
 */
function addressLines(state: FidelityState, words: string, placed?: NonNullable<AuditScope['placed']>): string[] {
  const row = (author: string, here: string, read = false): string[] => (author && here && words.includes(author) ? [placed === undefined ? `${author} of the author is ${here} here` : read ? `${author} was read as ${here}` : `the plan has ${here} where the author has ${author}`] : []);
  const shown = new Set(placed?.map((one) => one.from)), authorOf = (one: Record<string, unknown>): string => text(one.from) || text(one.original_literal);
  const given = new Set(placed === undefined ? [] : [...shown, ...state.replacements.filter(isRecord).map((one) => text(one.case)), ...state.rebindings.filter(isRecord).filter((one) => text(one.to)).map(authorOf)]);
  return [...new Set([
    ...(placed ?? []).flatMap(({ from, to }) => row(from, to)),
    ...state.rebindings.filter(isRecord).flatMap((one) => { const author = authorOf(one), to = text(one.to); return (to ? shown : given).has(author) ? [] : to ? row(author, to) : row(author, text(one.seat) && `the ${text(one.address_family)} address of ${text(one.seat)}`, true); }),
    ...state.replacements.filter(isRecord).flatMap((one) => row(text(one.case), text(one.bed))),
  ])];
}
/** A run of the characters of a name that is long enough to be counted wrong by eye. */
const NAME_RUN = /[A-Za-z0-9_][A-Za-z0-9._-]{31,}/g;

/**
 * Two sentences of the author that exclude each other, as the record of the recomposition says (open_issues, contradicting_sentences), beside the expected result they belong to:
 * a plan can check one of them, and an auditor that is not told so finds a device that does not do the other. The record names one sentence of the case. Where that is an expected result they belong to it, and where it is a step
 * to each expected result that has the words of one of them, by the rule that the check of a record holds a quote to; the first takes those that stand in the steps alone. recorded: as the releases up to 1.9.0 wrote it, with the
 * first in the place of the one that has the words.
 */
function withContradictions(expectations: FidelityBrief['expectations'], record: unknown, recorded: boolean): FidelityBrief['expectations'] {
  const rows = expectations.map((row) => ({ ...row })), words = (value: unknown): string => text(value).replace(/[\s\p{Cf}*`\\"“”]+/gu, '');
  for (const { atom, contradicting_sentences: pair } of isRecord(record) && Array.isArray(record.open_issues) ? record.open_issues.filter(isRecord) : []) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const named = rows.filter((one) => one.expectation_id === atom), theirs = named.length || recorded ? named : rows.filter((one) => pair.some((said) => words(said) && words(one.text).includes(words(said))));
    for (const row of theirs.length ? theirs : rows.slice(0, 1)) (row.contradiction ??= []).push(`The recomposition judges that “${text(pair[0])}” and “${text(pair[1])}” exclude each other, so that a plan can check only one of them`);
  }
  return rows;
}

/**
 * The notes as today's brief has them. On 2026-12-25 nine of 75 plans had another form than such a line names, and passed: the auditors had the note, and not the sentence of the manual that says what a device does
 * where nothing is set. A sentence of the case that is said to say otherwise is named and no more: a program checks only that the case has it, and whether it says anything of the line is for the auditor to judge.
 */
function notesTold(notes: NonNullable<AuditScope['notes']>, { author_steps, expectations }: Pick<FidelityState, 'author_steps' | 'expectations'>): BriefNote[] {
  const shown = new Set([...author_steps.map((step) => step.n), ...expectations.map((one) => one.expectation_id)]);
  const otherwise = (ids: readonly string[]): string => { const named = [...new Set(ids.map((id) => (shown.has(id) ? id : 'the title')))]; return `The recomposition judges that ${named.join(' and ')} ${named.length > 1 ? 'say' : 'says'} otherwise`; };
  return notes.map(({ below, text, lines = [] }) => {
    const told = lines.flatMap(({ line, quotes, replaced_by = [] }) => (quotes.length || replaced_by.length ? [{ line, ...(quotes.length ? { sources_say: quotes } : {}), ...(replaced_by.length ? { otherwise: otherwise(replaced_by) } : {}) }] : []));
    return { below, text, ...(told.length ? { lines: told } : {}) };
  });
}

/** What the brief of a plan has, with the texts of a release and what that release knew of addresses, of services and of the reading of the expected results. */
function briefBodies(item: string, original: unknown, plan: unknown, scope: AuditScope, recorded: EarlierBrief | null) {
  const read = readPlan(item, original, plan, scope, recorded);
  if (!read) return null;
  const { state, title } = read, blocks = briefBlocks(isRecord(plan) ? plan : {}, scope, read, recorded);
  const author_steps = state.author_steps.map((step) => ({ n: step.n, text: step.author_text ?? step.text, ...(step.author_text === undefined ? {} : { read_as: step.text, ...(step.basis ? { why: step.basis } : {}) }) }));
  const total = Math.max(0, ...(isRecord(plan) ? [plan.blocks, plan.steps] : []).map((list) => (Array.isArray(list) ? list.filter(isRecord).length : 0)));
  const kinds = [...new Set(blocks.flatMap((block) => (block.asserts ?? []).map((one) => one.op)))], left = leftOut(blocks, total);
  const names = literalLengths(blocks.flatMap((block) => [...strings(block.commands), ...(block.asserts ?? []).map((one) => text(one.text))]).flatMap((line) => line.match(NAME_RUN) ?? []));
  const words = JSON.stringify([scope.path ?? [], title, author_steps.map((step) => step.text), state.expectations]);
  const read_as = (id: string): { read_as?: string } => { const said = read.readings.get(id); return said === undefined ? {} : { read_as: said }; };
  const bodyWith = ({ question, ahead, readings, holds, ranges, notes, answer }: Asked, addresses: string[], services: readonly string[], expectations: FidelityBrief['expectations'], branch_notes: readonly BriefNote[]) => {
    const asked = [...author_steps, ...expectations].some((one) => 'read_as' in one) ? [...question.slice(0, ahead), readings, ...question.slice(ahead)] : [...question], held = kinds.flatMap((op) => (holds[op] ? [[op, holds[op]] as const] : []));
    return {
    schema: BRIEF_SCHEMA, item, question: [...asked.slice(0, -1), ...(services.length ? [SERVICES_QUESTION] : []), ...asked.slice(-1), ...(read.checks.some((check) => check.min !== undefined) ? [ranges] : []), ...(branch_notes.length ? [notes] : [])], ...(held.length ? { an_entry_holds_when: Object.fromEntries(held) } : {}),
    ...(scope.path?.length ? { path: scope.path } : {}), ...(branch_notes.length ? { branch_notes } : {}), ...(title && !scope.path?.includes(title) && !author_steps.some((step) => step.text === title) ? { intent: title } : {}),
    ...(scope.declared !== undefined ? { runs_in: scope.declared } : {}),
    author_steps, expectations, ...(addresses.length ? { addresses } : {}), ...(services.length ? { services } : {}), ...(left ? { blocks_left_out: left } : {}), blocks, ...(names.length ? { lengths_counted_by_program: names } : {}), answer,
    };
  };
  const addresses = addressLines(state, words, scope.placed ?? []), services = (upTo180(recorded) ? scope.services_180 : undefined) ?? scope.services ?? [], expectations = state.expectations.map((one) => ({ ...one, ...read_as(one.expectation_id) })), told = withContradictions(expectations, original, true);
  const noted = scope.notes ?? [], bare = noted.map(({ below, text }) => ({ below, text })), notes = notesTold(noted, state);
  const of180 = () => bodyWith(ASKED, addresses, services, told, notes);
  return {
    today: bodyWith(ASKED, addresses, services, withContradictions(expectations, original, false), notes),
    // As those releases wrote them: what an auditor is told from now on goes into today's brief alone, for the judgments that were recorded with these are found by their digests.
    // 1.8.0 and 1.9.0 asked what is asked today. What differs is where they had a contradiction and what they said of a check of the runner, and with 1.8.0 what it said of a compressed file and of a service (recorded).
    asked: { '1.9.0': of180, '1.8.0': of180, '1.7.0': () => bodyWith(ASKED_170, addresses, services, told, bare), '1.6.0': () => bodyWith(ASKED_160, addresses, services, expectations, bare), '1.5.0': () => bodyWith(ASKED_150, addressLines(state, words), [], state.expectations, bare) },
    indices: new Set<unknown>(state.blocks.map((block) => block.index)),
  };
}

/** What an auditor reads: the author's case, the plan in one form, and the question. */
export function fidelityBrief(item: string, original: unknown, plan: unknown, scope: AuditScope = {}): FidelityBrief | null {
  const made = briefBodies(item, original, plan, scope, null);
  if (!made) return null;
  const brief: FidelityBrief = { ...made.today, brief_sha256: sha(made.today) };
  EARLIER.set(brief, () => ({ digests: (['1.9.0', '1.8.0', '1.7.0', '1.6.0', '1.5.0', '1.4.0', '1.3.0', '@2'] as const).flatMap((form) => earlierBriefDigest(form, item, original, plan, scope) ?? []), indices: made.indices }));
  return brief;
}

/** What fits into a line of a brief beside its indent, its key and its comma: read_file shows the first 2,000 characters of a line. */
const LINE_CHARS = 1_950;
/**
 * A brief as the file an auditor reads: a line for each block and for each line of a text. What is too long for a line has one for each of its parts: with the reading of the recomposition one line
 * had 2,104 to 2,634 characters in 10 of 192 briefs, and their auditors read twice. A single string stays on its line, because the digest of the brief is taken of what it says.
 */
export function briefText(brief: FidelityBrief): string {
  const print = (value: unknown, pad: string, open: boolean): string => {
    if (!Array.isArray(value) && !isRecord(value)) return JSON.stringify(value);
    const [left, right] = Array.isArray(value) ? ['[', ']'] : ['{', '}'], inner = `${pad} `;
    const parts = (at: string): string[] => (Array.isArray(value) ? value.map((one) => print(one, at, false)) : Object.entries(value).map(([key, one]) => `${JSON.stringify(key)}:${print(one, at, key === 'text')}`));
    const line = Array.isArray(value) && value.length && open ? null : `${left}${parts(pad).join(',')}${right}`;
    return line !== null && line.split('\n').every((one) => one.length <= LINE_CHARS) ? line : `${left}\n${parts(inner).map((part) => inner + part).join(',\n')}\n${pad}${right}`;
  };
  return `{\n${Object.entries(brief).map(([key, value]) => ` ${JSON.stringify(key)}: ${print(value, ' ', true)}`).join(',\n')}\n}\n`;
}

export function unknownAuthorStepRefs(brief: Pick<FidelityBrief, 'author_steps'>, plan: unknown): Array<{ pointer: string; value: string }> {
  const known = new Set(brief.author_steps.map((s) => s.n)), data = isRecord(plan) ? plan : {}, out: Array<{ pointer: string; value: string }> = [];
  for (const field of ['blocks', 'steps'] as const) {
    const list = data[field];
    if (!Array.isArray(list)) continue;
    list.forEach((entry, k) => {
      if (isRecord(entry) && Array.isArray(entry.author_step_refs)) {
        entry.author_step_refs.forEach((v, j) => {
          if (typeof v !== 'string' || !known.has(v)) out.push({ pointer: `/${field}/${k}/author_step_refs/${j}`, value: String(v) });
        });
      }
    });
  }
  return out;
}

export interface AuthorStepCarrier { index: number; id?: string; refs: string[] }
export interface AuthorStepCoverage { noun: '步骤' | '块'; unit: '步' | '块'; list: '/steps' | '/blocks'; total: number; carriers: AuthorStepCarrier[]; uncovered: AuthorStep[] }

export function authorStepCoverage(brief: Pick<FidelityState, 'author_steps' | 'blocks'>, plan: unknown): AuthorStepCoverage {
  const data = isRecord(plan) ? plan : {};
  const rawBlocks = Array.isArray(data.blocks) && data.blocks.some(isRecord) ? data.blocks.filter(isRecord) : null;
  const rawSteps = !rawBlocks && Array.isArray(data.steps) ? data.steps.filter(isRecord) : null;
  const source = rawBlocks ?? rawSteps ?? brief.blocks;
  const inBlocks = rawBlocks !== null || (!rawSteps && brief.blocks.some((b) => 'cmds' in b));
  const carriers: AuthorStepCarrier[] = [];
  for (const [k, row] of source.entries()) {
    const refs = Array.isArray(row.author_step_refs) ? row.author_step_refs.filter((v): v is string => typeof v === 'string') : [];
    const index = typeof row.index === 'number' ? row.index : k + 1;
    if (refs.length) carriers.push({ index, ...(typeof row.id === 'string' && row.id ? { id: row.id } : {}), refs });
  }
  const named = new Set(carriers.flatMap((r) => r.refs));
  return { noun: inBlocks ? '块' : '步骤', unit: inBlocks ? '块' : '步', list: inBlocks ? '/blocks' : '/steps', total: source.length, carriers, uncovered: brief.author_steps.filter((s) => !named.has(s.n)) };
}

export const listed = (values: readonly string[], limit = 12): string => {
  const shown = values.slice(0, limit).join('、');
  return !values.length ? '无' : values.length > limit ? `${shown}…（共 ${values.length} 个）` : shown;
};

export const shownValue = (value: unknown): string => {
  if (value === undefined) return '没有';
  const s = JSON.stringify(value) ?? String(value);
  return [...s].length > 120 ? [...s].slice(0, 119).join('') + '…' : s;
};

/**
 * A test step of the author that no step of the plan names: message for people, english for the model that writes the plan. The English names a block by
 * its id and a step by its pointer, never by a number, and gives no total: a program may have put steps of its own between those of the writer.
 */
export function uncoveredAuthorStep(
  brief: FidelityState,
  coverage: AuthorStepCoverage,
  step: AuthorStep,
  opts: { placePrefix?: string; refSourceHint?: string; refSourceEnglish?: string } = {},
): { message: string; english: string } {
  const { noun, unit, list, total, carriers } = coverage;
  const rowsText = (rows: ReadonlyArray<{ index: number; id?: string }>): string =>
    unit === '块' ? listed(rows.map((r) => `第 ${r.index} 块${r.id !== undefined ? `（${r.id}）` : ''}`)) : `第 ${listed(rows.map((r) => String(r.index)))} 步`;
  const byRef = new Map<string, AuthorStepCarrier[]>();
  for (const row of carriers) for (const ref of row.refs) byRef.set(ref, [...(byRef.get(ref) ?? []), row]);
  const carrying = new Set(carriers.map((r) => r.index));
  const idByIndex = new Map(brief.blocks.flatMap((r) => (typeof r.index === 'number' && typeof r.id === 'string' && r.id ? [[r.index, r.id] as const] : [])));
  const bare = Array.from({ length: total }, (_, k) => k + 1).flatMap((idx) => (carrying.has(idx) ? [] : [{ index: idx, ...(idByIndex.has(idx) ? { id: idByIndex.get(idx) } : {}) }]));
  const named = [...byRef].map(([ref, rows]) => `${shownValue(ref)}：${rowsText(rows)}`).join('，');
  const place = `${opts.placePrefix ?? ''}${list}/<序号>/author_step_refs`;
  const refHint = opts.refSourceHint ?? `author_step_refs 里只能写测试用例 ${brief.item} 里测试步骤的编号`;
  const parts = [
    `测试步骤 ${step.n}（${shownValue(step.author_text ?? step.text)}）在自动化用例里没有${noun}声明实现它：没有一${unit}的 author_step_refs 写了 ${shownValue(step.n)}`,
    `位置：${place}`,
    `看到：${carriers.length ? `自动化用例共 ${total} ${unit}，写了 author_step_refs 的是 ${named}${bare.length ? `，没写的是${rowsText(bare)}` : ''}` : `自动化用例共 ${total} ${unit}，没有一${unit}写了 author_step_refs`}`,
    `允许：${listed(brief.author_steps.map((r) => r.n))}`,
    refHint,
    ...(step.author_text !== undefined ? [`重组记录把这一步改写成 ${shownValue(step.text)}${step.adapted_commands?.length ? `，命令 ${listed(step.adapted_commands.map(shownValue), 3)}` : ''}`] : []),
    `下一步：在实现它的${noun}的 author_step_refs 里加上 ${shownValue(step.n)}；现有各${noun}都不实现它，就补上实现它的${noun}并在那一${unit}写上 ${shownValue(step.n)}；确认实现不了的，不要删这条测试步骤，也不要硬凑一${unit}，在最终回复里向主代理报告缺什么、为什么实现不了（自动化用例里没有单独声明某条测试步骤实现不了的写法）`,
  ];
  const all = (values: readonly string[], limit = 12): string => !values.length ? 'none' : values.slice(0, limit).join(', ') + (values.length > limit ? `... (${values.length} total)` : '');
  // Cut inside the quotes, so that a reader sees where the words of the author end.
  const words = (text: string): string => JSON.stringify([...text].length > 120 ? [...text].slice(0, 119).join('') + '…' : text);
  const one = unit === '块' ? 'block' : 'step', n = words(step.n), at = (rows: ReadonlyArray<{ index: number; id?: string }>): string => all(rows.map((r) => r.id ?? `${list}/${r.index - 1}`));
  const seen = carriers.length ? `${[...byRef].map(([ref, rows]) => `${words(ref)} in ${at(rows)}`).join(', ')}${bare.length ? `, none in ${at(bare)}` : ''}` : `none in any ${one}`;
  const english = [
    `no ${one} of the plan says that it carries out the test step ${step.n} (${words(step.author_text ?? step.text)}): ${n} stands in no author_step_refs (at ${opts.placePrefix ?? ''}${list}/<n>/author_step_refs; got ${seen}; allowed: ${all(brief.author_steps.map((r) => r.n))})`,
    opts.refSourceEnglish ?? `Only the ids of the test steps of the case ${brief.item} go into author_step_refs`,
    ...(step.author_text !== undefined ? [`The recomposition record rewrites this step as ${words(step.text)}${step.adapted_commands?.length ? `, with the commands ${all(step.adapted_commands.map(words), 3)}` : ''}`] : []),
    `Next: add ${n} to the author_step_refs of the ${one} that carries it out; where no ${one} does, add the ${one} that does and write ${n} there. Where it cannot be carried out, do not delete this test step and do not make up a ${one}: report to the coordinator in your final reply what is missing and why it cannot be carried out (a plan has no way to say this of a single test step)`,
  ];
  return { message: parts.join('；'), english: english.join('. ') };
}
/** The text for people alone. */
export const uncoveredAuthorStepText = (...given: Parameters<typeof uncoveredAuthorStep>): string => uncoveredAuthorStep(...given).message;

export type FidelityCode = 'fidelity_missing' | 'fidelity_stale' | 'fidelity_shape' | 'scenario_changed' | 'author_step_unrealized' | 'author_step_unbound';
/**
 * message is for the people who read a check, english the same for a model. A verdict that is missing or stale is told to people alone. Of a test step that the audit
 * sends back, english has the whole reason. advice, where there is some, holds for every step of its kind: a text about several steps says each of these sentences once.
 */
export interface FidelityProblem { code: FidelityCode; pointer: string; message: string; english?: string; advice?: readonly string[] }
/** The problems as a tool prints them to a model: with the English text, where there is one, in place of the other. */
export const problemsForModel = (problems: readonly FidelityProblem[]): Array<Omit<FidelityProblem, 'english' | 'advice'>> => problems.map(({ english, advice = [], ...problem }) => ({ ...problem, message: [english ?? problem.message, ...advice].join('. ') }));
const ADD_A_STEP = 'Add a step for a test step that none carries out, or report why it cannot be carried out';
type Refused = { ok: false; pointer: string; message: string; english: string };
const refused = (pointer: string, message: string, english: string): Refused => ({ ok: false, pointer, message, english });
export type DisclosureStatus = 'unconfirmed' | '未确认';
export type DisclosureActor = 'model' | '模型';
export interface ModelDisclosure { status: DisclosureStatus; decided_by: DisclosureActor; model_version: string; request_sha256?: string; prompt_version?: string; review_required_steps?: string[] }
export interface ModelJudgment { status: DisclosureStatus; decided_by: DisclosureActor; model_version: string; task: 'match' | 'choice' | 'sequence'; choice: string; confidence: number | null; gate?: { action: 'pass' | 'review' | 'reject'; reason?: string }; request_sha256?: string }
export interface FidelityRow { n: string; verdict: FidelityVerdict; step_indices: number[]; rationale: string; model_judgment?: ModelJudgment }

const isSha64 = (v: unknown): v is string => typeof v === 'string' && v.trim().length === 64 && [...v].length === 64;
const isShortStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && [...v].length <= max;
const TASKS = ['match', 'choice', 'sequence'] as const;
const GATE_ACTIONS = ['pass', 'review', 'reject'] as const;
const DISCLOSURE_STATUSES = ['unconfirmed', '未确认'] as const;
const DISCLOSURE_ACTORS = ['model', '模型'] as const;

function validateModelBase(raw: unknown, at: string, name: string, allowed: readonly string[]): { ok: true; record: Record<string, unknown>; status: DisclosureStatus; decided_by: DisclosureActor; model_version: string; request_sha256?: string } | Refused {
  if (!isRecord(raw) || Object.keys(raw).some((k) => !allowed.includes(k))) return refused(at, name === 'model_disclosure' ? `model_disclosure 仅允许 ${allowed.join('、')}` : 'model_judgment 字段超出约定集合', `${name} must be an object with no fields but ${allowed.join(', ')}`);
  if (!(DISCLOSURE_STATUSES as readonly unknown[]).includes(raw.status)) return refused(`${at}/status`, `${name}.status 须为 unconfirmed 或 未确认`, `${name}.status must be "unconfirmed" or "未确认"`);
  if (!(DISCLOSURE_ACTORS as readonly unknown[]).includes(raw.decided_by)) return refused(`${at}/decided_by`, `${name}.decided_by 须为 model 或 模型`, `${name}.decided_by must be "model" or "模型"`);
  if (!isShortStr(raw.model_version, 128)) return refused(`${at}/model_version`, `${name}.model_version 须为非空版本串（<=128 字）`, `${name}.model_version must be a version of 1 to 128 characters`);
  if (raw.request_sha256 !== undefined && !isSha64(raw.request_sha256)) return refused(`${at}/request_sha256`, `${name}.request_sha256 须为 64 字符摘要`, `${name}.request_sha256 must be a digest of 64 characters`);
  return { ok: true, record: raw, status: raw.status as DisclosureStatus, decided_by: raw.decided_by as DisclosureActor, model_version: raw.model_version, ...(raw.request_sha256 !== undefined ? { request_sha256: raw.request_sha256 } : {}) };
}

export function validateModelDisclosure(raw: unknown, at: string): { ok: true; value: ModelDisclosure } | Refused {
  const b = validateModelBase(raw, at, 'model_disclosure', ['status', 'decided_by', 'model_version', 'request_sha256', 'prompt_version', 'review_required_steps']);
  if (!b.ok) return b;
  const { record } = b;
  if (record.prompt_version !== undefined && !isShortStr(record.prompt_version, 128)) return refused(`${at}/prompt_version`, 'model_disclosure.prompt_version 须为非空字符串（<=128 字）', 'model_disclosure.prompt_version must be a string of 1 to 128 characters');
  if (record.review_required_steps !== undefined && (!Array.isArray(record.review_required_steps) || record.review_required_steps.length > LIMITS.steps || record.review_required_steps.some((s) => !isShortStr(s, 64)))) {
    return refused(`${at}/review_required_steps`, 'model_disclosure.review_required_steps 须为步骤号字符串数组', 'model_disclosure.review_required_steps must be a list of ids of test steps');
  }
  return { ok: true, value: { status: b.status, decided_by: b.decided_by, model_version: b.model_version, ...(b.request_sha256 ? { request_sha256: b.request_sha256 } : {}), ...(record.prompt_version !== undefined ? { prompt_version: record.prompt_version as string } : {}), ...(record.review_required_steps !== undefined ? { review_required_steps: [...(record.review_required_steps as string[])] } : {}) } };
}

export function validateModelJudgment(raw: unknown, at: string): { ok: true; value: ModelJudgment } | Refused {
  const b = validateModelBase(raw, at, 'model_judgment', ['status', 'decided_by', 'model_version', 'task', 'choice', 'confidence', 'gate', 'request_sha256']);
  if (!b.ok) return b;
  const { record } = b;
  if (!TASKS.includes(record.task as (typeof TASKS)[number])) return refused(`${at}/task`, 'model_judgment.task 只能是 match、choice、sequence', 'model_judgment.task must be match, choice or sequence');
  if (!isShortStr(record.choice, 128)) return refused(`${at}/choice`, 'model_judgment.choice 须为非空字符串', 'model_judgment.choice must be a string of 1 to 128 characters');
  if (record.confidence !== null && (typeof record.confidence !== 'number' || !Number.isFinite(record.confidence) || record.confidence < 0 || record.confidence > 1)) {
    return refused(`${at}/confidence`, 'model_judgment.confidence 须为 0..1 有限小数或 null', 'model_judgment.confidence must be a number from 0 to 1, or null');
  }
  let gate: ModelJudgment['gate'];
  if (record.gate !== undefined) {
    if (!isRecord(record.gate) || Object.keys(record.gate).some((k) => k !== 'action' && k !== 'reason')) return refused(`${at}/gate`, 'model_judgment.gate 只允许 action 和可选 reason', 'model_judgment.gate has action and may have reason, nothing else');
    if (!GATE_ACTIONS.includes(record.gate.action as (typeof GATE_ACTIONS)[number])) return refused(`${at}/gate/action`, 'model_judgment.gate.action 只能是 pass、review、reject', 'model_judgment.gate.action must be pass, review or reject');
    if (record.gate.reason !== undefined && (typeof record.gate.reason !== 'string' || [...record.gate.reason].length > 512)) return refused(`${at}/gate/reason`, 'model_judgment.gate.reason 长度不能超过 512', 'model_judgment.gate.reason must be a string of at most 512 characters');
    gate = { action: record.gate.action as 'pass' | 'review' | 'reject', ...(typeof record.gate.reason === 'string' ? { reason: record.gate.reason } : {}) };
  }
  return { ok: true, value: { status: b.status, decided_by: b.decided_by, model_version: b.model_version, task: record.task as ModelJudgment['task'], choice: record.choice, confidence: record.confidence as number | null, ...(gate ? { gate } : {}), ...(b.request_sha256 ? { request_sha256: b.request_sha256 } : {}) } };
}

export function embedFidelity(brief: FidelityBrief, judgment: Record<string, unknown>): Record<string, unknown> {
  return { brief_sha256: brief.brief_sha256, steps: judgment.steps, disclosure: judgment.disclosure, ...(judgment.model_disclosure !== undefined ? { model_disclosure: judgment.model_disclosure } : {}) };
}

export function fidelityJudgmentProblems(brief: FidelityBrief | null, judgment: unknown): { problems: FidelityProblem[]; rows: FidelityRow[] } {
  if (!isRecord(judgment) || Object.keys(judgment).some((k) => !['steps', 'disclosure', 'model_disclosure'].includes(k))) {
    return { problems: [{ code: 'fidelity_shape', pointer: '/', message: '判断文件只写 steps、disclosure（及可选 model_disclosure）；brief_sha256 由并入步骤写入，不由独立判断填写',
      english: 'the verdict file has steps and disclosure, may have model_disclosure, and nothing else. The program writes brief_sha256 when it takes the verdict over' }], rows: [] };
  }
  return validateFidelityRows(brief, judgment, '');
}

export interface FidelityProblemsOptions { missingMessage?: string; staleHint?: string }
export function fidelityProblems(brief: FidelityBrief, fidelity: unknown, opts: FidelityProblemsOptions = {}): { problems: FidelityProblem[]; rows: FidelityRow[] } {
  const at = '/data/fidelity';
  if (fidelity === undefined) return { problems: [{ code: 'fidelity_missing', pointer: at, message: opts.missingMessage ?? '缺场景保真审计：用保真简报生成器算出当前简报并交给独立检查流程按规则逐条判断，再将判断并入后提交' }], rows: [] };
  if (!isRecord(fidelity) || Object.keys(fidelity).some((k) => !['brief_sha256', 'steps', 'disclosure', 'model_disclosure'].includes(k))) {
    return { problems: [{ code: 'fidelity_shape', pointer: at, message: 'data.fidelity 只允许 brief_sha256、steps、disclosure 及可选 model_disclosure' }], rows: [] };
  }
  const digest = fidelity.brief_sha256, current = digest === brief.brief_sha256, earlier = current ? undefined : EARLIER.get(brief)?.();
  if (!current && !(typeof digest === 'string' && earlier?.digests.includes(digest))) {
    return { problems: [{ code: 'fidelity_stale', pointer: `${at}/brief_sha256`, message: `这份审计判断针对的不是${opts.staleHint ? '这份自动化用例的' : '当前'}简报（应为 ${brief.brief_sha256.slice(0, 12)}…）：${opts.staleHint ?? '实现改过就重算简报、重新审计并重新并入'}` }], rows: [] };
  }
  return validateFidelityRows(brief, fidelity, at, earlier?.indices);
}

function validateFidelityRows(brief: FidelityBrief | null, fidelity: Record<string, unknown>, at: string, numbers?: ReadonlySet<unknown>): { problems: FidelityProblem[]; rows: FidelityRow[] } {
  const shape = (pointer: string, message: string, english: string) => ({ problems: [{ code: 'fidelity_shape' as const, pointer, message, english }], rows: [] });
  if (typeof fidelity.disclosure !== 'string' || !fidelity.disclosure.trim() || fidelity.disclosure.length > LIMITS.disclosure) return shape(`${at}/disclosure`, `disclosure 是给用户看的一段中文说明，1 到 ${LIMITS.disclosure} 字`, `disclosure must be a paragraph in Chinese for the user, of 1 to ${LIMITS.disclosure} characters`);
  if (fidelity.model_disclosure !== undefined) {
    const md = validateModelDisclosure(fidelity.model_disclosure, `${at}/model_disclosure`);
    if (!md.ok) return shape(md.pointer, md.message, md.english);
  }
  if (!Array.isArray(fidelity.steps) || !fidelity.steps.length || fidelity.steps.length > LIMITS.steps) return shape(`${at}/steps`, `steps 是 1 到 ${LIMITS.steps} 行判断，每条测试步骤一行`, `steps must hold 1 to ${LIMITS.steps} rows, one for each test step`);
  const expected = brief?.author_steps.map((s) => s.n), indices = numbers ?? (brief ? new Set<unknown>(brief.blocks.map((b) => b.index)) : null);
  const rows: FidelityRow[] = [], seen = new Set<string>(), rowKeys = new Set(['n', 'verdict', 'step_indices', 'rationale', 'model_judgment']);
  for (const [k, raw] of fidelity.steps.entries()) {
    const p = `${at}/steps/${k}`;
    if (!isRecord(raw) || Object.keys(raw).some((k2) => !rowKeys.has(k2)) || !['n', 'verdict', 'step_indices', 'rationale'].every((req) => Object.hasOwn(raw, req))) {
      return shape(p, '每行须写 n、verdict、step_indices、rationale（可选 model_judgment）', 'a row has n, verdict, step_indices and rationale, may have model_judgment, and nothing else');
    }
    let modelJudgment: ModelJudgment | undefined;
    if (raw.model_judgment !== undefined) {
      const mj = validateModelJudgment(raw.model_judgment, `${p}/model_judgment`);
      if (!mj.ok) return shape(mj.pointer, mj.message, mj.english);
      modelJudgment = mj.value;
    }
    if (typeof raw.n !== 'string' || !raw.n.trim() || expected !== undefined && !expected.includes(raw.n)) return shape(`${p}/n`, `n 抄简报 author_steps 里的测试步骤号（${expected?.join('、') ?? '非空步骤号'}）`, `n must be the id of a test step as author_steps of the brief has it${expected ? `: ${expected.join(', ')}` : ''}`);
    if (seen.has(raw.n)) return shape(`${p}/n`, `测试步骤 ${raw.n} 判了两次；每条只判一次`, `the test step ${raw.n} is judged twice; judge each test step once`);
    if (!(FIDELITY_VERDICTS as readonly unknown[]).includes(raw.verdict)) return shape(`${p}/verdict`, `verdict 只能是 ${FIDELITY_VERDICTS.join('、')}`, `verdict must be one of ${FIDELITY_VERDICTS.join(', ')}`);
    if (!Array.isArray(raw.step_indices) || raw.step_indices.length > LIMITS.indices || raw.step_indices.some((i) => typeof i !== 'number' || !Number.isSafeInteger(i) || i < 0 || indices !== null && !indices.has(i))) return shape(`${p}/step_indices`, '只写简报 blocks 里的 index', 'step_indices must be a list of values that index has in blocks of the brief');
    if (typeof raw.rationale !== 'string' || !raw.rationale.trim() || raw.rationale.length > LIMITS.rationale) return shape(`${p}/rationale`, `rationale 写判断依据，只依据简报里的原文和自动化用例的步骤，1 到 ${LIMITS.rationale} 字`, `rationale must say in 1 to ${LIMITS.rationale} characters what the judgment rests on, from the texts and the plan steps of the brief alone`);
    seen.add(raw.n);
    rows.push({ n: raw.n, verdict: raw.verdict as FidelityVerdict, step_indices: [...new Set(raw.step_indices as number[])].sort((a, b) => a - b), rationale: raw.rationale.trim(), ...(modelJudgment ? { model_judgment: modelJudgment } : {}) });
  }
  const undecided = expected?.filter((n) => !seen.has(n)) ?? [];
  if (undecided.length) return shape(`${at}/steps`, `测试步骤 ${undecided.join('、')} 没有判断；每条测试步骤恰好一行`, `no judgment of the test steps ${undecided.join(', ')}; each test step has exactly one row`);
  const problems: FidelityProblem[] = [];
  for (const row of rows) {
    const p = `${at}/steps/${fidelity.steps.findIndex((s) => isRecord(s) && s.n === row.n)}`;
    if (brief && row.verdict === 'changed') problems.push({ code: 'scenario_changed', pointer: p, message: cut(`审核没有放行测试步骤 ${row.n}：${row.rationale}`, LIMITS.changed),
      // A judgment service answers another question and gives no counterexample.
      english: `${row.model_judgment ? `the audit did not release the test step ${row.n}` : `for the test step ${row.n} the audit found a wrong device that the plan would still pass`}: ${JSON.stringify(row.rationale)}` });
    else if (brief && row.verdict === 'unrealized') problems.push({ code: 'author_step_unrealized', pointer: p, message: cut(`自动化用例里没有步骤实现测试步骤 ${row.n}：补上实现它的步骤，或报告它实现不了的原因。审计理由：${row.rationale}`, LIMITS.unrealized),
      english: `no step of the plan carries out the test step ${row.n}. The reason of the audit: ${JSON.stringify(row.rationale)}`, advice: [ADD_A_STEP] });
    else if (row.verdict === 'preserved' && !row.step_indices.length) problems.push({ code: 'author_step_unbound', pointer: `${p}/step_indices`, message: `审计判测试步骤 ${row.n} 保留了，却没有指出自动化用例里哪几步实现它；判保留的每条步骤都要写 step_indices`,
      english: `the test step ${row.n} is judged preserved, and its row does not say which steps of the plan carry it out; a preserved row needs step_indices` });
  }
  return { problems, rows };
}
