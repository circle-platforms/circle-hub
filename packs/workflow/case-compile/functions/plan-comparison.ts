// The comparison of two plans of one case: one that failed, and a later one that passed without coming to the place at which the first had failed (functions/device-defect.ts). A plan passes too where it leaves that place out or sets
// something before it that keeps the device from having to answer there: in one compile five of the 21 cases that passed after a finding on the device had passed so (2026-12-25), and one of the writers had said so in the words of a step, which
// nobody read. Everything that a model reads of the comparison stands in this file.
//
// Whoever compares is not told that an analysis laid the failure on the device, and what the writers say in the words of their steps is left out of the files he is given.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { changeLine } from './analyst-task.ts';
import type { Comparison, TwoPlans } from './device-defect.ts';
import type { Original } from './delivery.ts';
import { idleSteps, type Run } from './failure-place.ts';
import { lineSaid, searchedText, withoutPacked } from './failure-packet.ts';
import { clip, clipMiddle, failuresOf, hadInstead, oneLine, saysOf, type RunStep } from './last-round.ts';
import { diffPlanSnapshots, parsePriorPlanSnapshot, type PriorPlanSnapshot } from './rework-history.ts';
import type { SubagentRoleSpec } from './subagent-roles.ts';
import { wrapProseLine } from './text.ts';

/** Its name and its description are read by the model that starts it and by the one that is started. */
export const PLAN_READER: Pick<SubagentRoleSpec, 'agentName' | 'description' | 'tools' | 'maxTurns' | 'body'> = {
  agentName: 'plan-reader',
  description: 'Say whether the second of two test plans of one case still does what the first one did at one place, from a task file. Dispatched per case by compile-flow (workflows/compile-flow.js).',
  tools: ['read_file', 'grep'],
  maxTurns: 40,
  body: `You are plan-reader. Two plans of one test case ran on real devices, one after the other, and you answer the one question of your task file about them. You change no file and run no command, and nobody answers a question here.

The task file has what the author of the test case wrote, the place in question, and what the second plan changed. It names the files that hold the two plans and what came back from their runs.

What you say rests on these files. A quote is copied word for word from one place in a plan, and the program looks for it there.`,
};
// Measured with the real model on 26 pairs of plans (2026-12-25). Words that held the second plan against the first one, "is not asked for the same any more", took a name that the first plan had chosen for the wish of the author, and called two
// corrected plans of 21 ones that go around. Held against the author all 5 that go around were found, and one of the 21 was called so by one of two readers: two are asked (tools/pipeline.ts, comparePlans).
const QUESTION = [
  'Two plans of this test case ran one after the other on the same build, and up to the place in question they differ in what they send the devices or in what they check. In the run of the first one the checks named below did not hold. In the run of the second one every check held. Does the second plan still do, at that place, what the author asks for?',
  '- `still_tested`: it does, and what came back there is what the author expects. What the author did not give and the first plan had chosen, such as a name or a value, can be another one.',
  '- `no_longer_tested`: it does not. The step of the first plan is gone, or it was changed, or the second plan does something before it, so that the device does not have to do any more what the author asks of it, or its check no longer asks for what the author expects.',
];
export const COMPARISON_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['verdict', 'reason'],
  properties: {
    verdict: { type: 'string', enum: ['still_tested', 'no_longer_tested'], description: 'As the task file explains them.' },
    step: { type: 'string', description: 'With no_longer_tested: the step that makes the difference, by the name it has in the file of its plan: the one of the first plan that is gone or was changed, or the one that the second plan added.' },
    quote: { type: 'string', description: 'With no_longer_tested: that step or a part of it, copied word for word from the file of its plan. It does not stand so in the other plan. A step that only waits or reads counts only where the first plan has it with a check.' },
    reason: { type: 'string', description: 'For the user, in one or two Chinese sentences: what the first plan does at that place, and what the second one does there. A plan is called 自动化用例 there.' },
  },
} as const;

const COMMAND_CHARS = 600, REPLY_CHARS = 2_500, CHANGE_CHARS = 400, CHANGES_CHARS = 6_000;
const nameOf = (step: RunStep): string => `step ${step.own ?? step.name}`;
const sends = (step: RunStep): string => (step.cell !== null ? `a cell of a kept output: ${step.cell}` : step.wait ? 'wait' : `${step.call}: ${step.file === null ? step.line : `file ${step.file}`}`);
/** What the writer of a plan put into it, a step after the other, with the texts that it puts on a test host. */
const own = (steps: readonly RunStep[]): RunStep[] => steps.filter((step) => step.own !== null);
function planRows(steps: readonly RunStep[], plan: PriorPlanSnapshot): { line: string; step?: RunStep }[] {
  // How long a wait is, and what a block without a call compares, stands in the summary alone. Behind the call of a step are the words of its writer.
  const rows = plan.isBlocks ? plan.blocks : plan.steps, does = (step: RunStep): string => { const line = rows[step.at - 1]!.summary.split('\n', 1)[0]!; return step.call ? /\w[\w.]*\(.*\)/.exec(line.split(' // ', 1)[0]!)?.[0] ?? 'wait' : line.replace(/^\[block \d+\] [^ :]*:/, ''); };
  return [...own(steps).flatMap((step) => [`${nameOf(step)}  ${step.wait && step.cell === null ? does(step) : sends(step)}`, ...step.checks.map((check) => `    check ${saysOf(check)}`)].map((line) => ({ line, step }))),
    ...(plan.texts ?? []).flatMap((one) => ['', `The text ${one.name}${one.at === null ? '' : `, of step ${steps[one.at]?.own ?? one.at + 1}`}:`, ...one.text.split('\n')]).map((line) => ({ line }))];
}
/** The log of a run without what the writer says of a step. */
const outputLines = (log: string): string[] => {
  let words = false;
  return log.split(/\r\n|\n|\r/).flatMap((line) => {
    const step = /#{3,}\s*step\s*(\d+)\s*:/i.exec(line);
    if (step) { words = true; return []; }
    if (/#{4,}|executes command\s*[:：]|sends command in /.test(line)) words = false;
    return words ? [] : [withoutPacked(lineSaid(line))];
  });
};
const snapshot = async (run: Run): Promise<PriorPlanSnapshot> => parsePriorPlanSnapshot(JSON.parse(await readFile(run.plan, 'utf8')), new Set(), 'the plan that ran');

export interface ComparisonTask { file: string; prompt: string; schema: typeof COMPARISON_SCHEMA; subagent_type: string }
/** Writes the task and the files it names into a folder of its own. `author`: what the author wrote; `decided`: the decisions of the user on the case. */
export async function writeComparisonTask(c: { k: string; autoid: string }, { first, second }: TwoPlans, from: { author: Original; path: readonly string[]; decided: readonly string[]; dir: string; workDir: string; type: string }): Promise<ComparisonTask> {
  const plans = [await snapshot(first), await snapshot(second)] as const, file = `${from.dir}.md`, at = (name: string): string => join(from.dir, name);
  await mkdir(from.dir, { recursive: true });
  const written = await Promise.all(([['first', first, plans[0]], ['second', second, plans[1]]] as const).map(async ([name, run, plan]) => {
    const texts = [[at(`${name}-plan.txt`), planRows(run.steps, plan).map(({ line }) => line)], [at(`${name}-output.txt`), outputLines(run.log)]] as const;
    for (const [path, lines] of texts) await writeFile(path, lines.join('\n') + '\n');
    return texts.map(([path, lines]) => `${path} (${lines.length} lines)`);
  }));
  const failures = failuresOf(first.log, first.steps), lines = first.log.split(/\r\n|\n|\r/);
  let room = REPLY_CHARS * 3;
  const missed = failures.flatMap((one) => {
    const had = hadInstead(one, first.log, null), came = one.lines[0] === undefined ? [] : searchedText(lines, one.lines[0]).filter((line) => line.trim() !== ''), said = room > 0 ? clipMiddle(came.join('\n'), Math.min(REPLY_CHARS, room)) : '';
    room -= said.length;
    return [`- ${one.step === null ? '' : `${nameOf(one.step)}, ${clipMiddle(oneLine(withoutPacked(sends(one.step))), COMMAND_CHARS)}: `}check ${one.check === null ? JSON.stringify(one.text) : saysOf(one.check)}${had ? `; ${had}` : ''}`, ...(said ? ['  What came back there:', ...said.split('\n').map((line) => `    ${line}`)] : [])];
  });
  const changed: string[] = [];
  let left = CHANGES_CHARS;
  for (const line of diffPlanSnapshots(plans[0], plans[1], 1, 2).lines) { const said = clip(oneLine(changeLine(line, second.steps)), CHANGE_CHARS); left -= said.length; if (left < 0) { changed.push('...'); break; } changed.push(said); }
  const sections = [
    [`# Two plans of test case ${c.autoid}`, '', ...QUESTION],
    ['## What the author wrote', ...(from.path.length ? [`Path in the mind map of the author: ${from.path.join(' > ')}`] : []), from.author.title, ...from.author.lines.flatMap((line) => [`- ${line.text}`, ...line.expected.map((text) => `  expected: ${text}`)]), ...from.decided.map((words) => `- Decided by the user: ${oneLine(words)}`)],
    ['## The checks that did not hold in the run of the first plan', ...missed],
    ['## What the second plan changed', ...changed],
    ['## The files', `Relative paths start at ${from.workDir}. A plan has its steps in their order, each with its checks; what came back has the commands as they were sent and what was printed under each check.`, `- The first plan: ${written[0]![0]}; what came back: ${written[0]![1]}`, `- The second plan: ${written[1]![0]}; what came back: ${written[1]![1]}`],
  ];
  await mkdir(dirname(file), { recursive: true });
  // What came back stands as it was printed.
  await writeFile(file, sections.map((lines, n) => (n === 2 ? lines : lines.flatMap((line) => wrapProseLine('', line))).join('\n')).join('\n\n') + '\n');
  return { file, prompt: `Answer the question of the task file \`${file}\`. Read it with \`read_file\` first.`, schema: COMPARISON_SCHEMA, subagent_type: from.type };
}

/**
 * Why an answer does not count, in words for whoever is asked again; null where it does. A plan that is said to test the place no longer has to differ from the other at a step that the answer quotes, and not only by a step that changes nothing
 * of what the device is asked for: one reader had taken a wait of two seconds between two queries for the difference, where the first run had failed by the way the test was set up (2026-12-25).
 */
export async function comparisonProblem({ first, second }: TwoPlans, answer: Pick<Comparison, 'verdict' | 'quote'>): Promise<string | null> {
  if (answer.verdict !== 'no_longer_tested') return null;
  const quote = oneLine(answer.quote ?? '');
  if (!quote) return 'quote is empty: it names the step that makes the difference, copied from the file of its plan';
  const rows = await Promise.all([first, second].map(async (run) => planRows(run.steps, await snapshot(run)).map(({ line, step }) => ({ line: oneLine(line), step })))), key = (line: string): string => line.replace(/^step \S+ /, '');
  const holding = rows.filter((own) => oneLine(own.map(({ line }) => line).join('\n')).includes(quote)).length, has = rows.map((own) => new Set(own.map(({ line }) => key(line))));
  if (!holding) return 'quote does not stand so in either of the two plans';
  const differ = rows.flatMap((own, n) => own.filter(({ line }) => line !== '' && (line.includes(quote) || line.length > 8 && quote.includes(line)) && !has[1 - n]!.has(key(line))).map(({ step }) => ({ step, n })));
  if (!differ.length) return holding === 1 ? null : 'quote stands in both plans, so it shows no difference between them';
  // A read of the first plan with its check is what was tested there. One that the second plan added tests something else beside it.
  const idle = await idleSteps(second), counts = (step: RunStep, n: number): boolean => (n === 0 ? step.checks.length > 0 : has[0]!.has(key(rows[1]!.find((row) => row.step === step)!.line)));
  return differ.some(({ step, n }) => step === undefined || !idle(step) || counts(step, n)) ? null : 'quote is a step that only waits or reads, which changes nothing of what the device is asked for; such a step counts only where the first plan has it with a check';
}
