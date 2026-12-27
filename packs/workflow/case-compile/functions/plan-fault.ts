// The last question before a case ends as a defect of the device (functions/device-defect.ts): whether its plan has a fault of its own, for which its checks fail on a device that does everything right, too. One reader is asked, once for each plan, and is
// told nothing of what an analysis found: he reads the plan, its runs and the documents (renderPlanFaultTask of analyst-task.ts). Where he names a fault, and the program finds the lines that he quotes, that takes the place of the finding, and the case
// goes on as one whose plan is at fault. Everything else that he says is that he found none. The texts here were measured with the real model on plans that a device had failed and on plans that were at fault (2026-12-25): none of
// the first was talked down. There the folder of the reader had nothing but the task and its files, and the headings of the log had not the words of the writer.
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { CaseNote } from './delivery.ts';
import { oneLine, saysOf } from './last-round.ts';
import { ownWordsOf, planIdsIn } from './own-words.ts';
import type { Run } from './plan-runs.ts';
import { NO_PROPOSAL, parsePriorPlanSnapshot } from './rework-history.ts';
import { namesNone } from './root-cause.ts';
import type { SubagentRoleSpec } from './subagent-roles.ts';
import { clip, isRecord } from './text.ts';
import { replaceFile } from './whole-file.ts';

/** The folder of a case that keeps the answers, and what its next writer is given of one that names a fault. */
export const PLAN_FAULT_DIRECTORY = 'plan-fault';
/** Its name and its description are read by the model that starts it and by the one that is started. */
export const PLAN_FAULT_READER: Pick<SubagentRoleSpec, 'agentName' | 'description' | 'tools' | 'maxTurns' | 'body'> = {
  agentName: 'plan-fault-reader',
  description: 'Say whether the plan of a failed test case has a fault of its own, from its task file. Dispatched per case by compile-flow (workflows/compile-flow.js).',
  tools: ['read_file', 'ls', 'grep'],
  maxTurns: 40,
  body: `You are plan-fault-reader. The plan of one test case ran on real devices and some of its checks failed. You answer one question: can a device that does everything right have given this output to this plan? If it can, the plan has a fault of its own, and you name it.

Your task file has what the author of the test case wrote, each step as it was sent, and what came back. You change no file and run no command, and nobody answers a question here.

## The plan

The words that the task file gives as the author's are right, and the expected result counts as the author wrote it. They speak of a device that is set up for what they ask, and of real clients and servers. A model made the plan from them. What the author did not write is the model's own and can be wrong: a command, a value, an address, the order and the moment of the steps, each line of the clients, servers and scripts that it puts on the test hosts, and the text or the number that a check looks for.

## A device that does everything right

For exactly what the plan sent, it gives what the author's words, the locked manual with its examples, the command tree, the bound specification and the standards of the protocols say. An output that a document or a standard describes for it is right, also where a check looks for something else. Where the documents and the standards say nothing, the author's expected result holds.

## A fault of the plan

Where a device that does everything right can have given the output at every failed check, the plan has a fault. The fault goes against the author's words, a document, a standard or what real clients and servers do, and lines of the plan or of its outputs show it:

- A step is missing, or a step does not do what the author asks for.
- A client, a server or a script of the plan does something that the standard of its protocol does not allow, or that a real one does not do.
- A check looks for something that the author did not write and that the device does not have to give there, or not yet.

Where the author's words, a document or a standard rule out the output at one failed check, the device did wrong and the plan has no fault. That another plan could bring this device to the expected result is no fault of this plan.`,
};
export const PLAN_FAULT_QUESTION = 'Can a device that does everything right have given this output to this plan? If it can, name the fault of the plan.';
export const PLAN_FAULT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['step', 'lines', 'why', 'root_cause'],
  properties: {
    step: { type: ['string', 'null'], description: 'The name of the step at fault: the first word of its line in the task file, and nothing else. For a missing step, the name of the one it has to come before. null where the plan has no fault.' },
    lines: { type: 'array', items: { type: 'string' }, description: 'The lines of the plan or of the output of a run that show the fault, each copied word for word. A program looks for them there, and a fault whose lines it does not find does not count. Words of a document stand in why, not here. Empty where the plan has no fault.' },
    why: { type: 'string', description: 'In English, for the model that writes the plan again. With a fault: what is wrong in the plan, the words that it goes against, and why a device that does everything right can give the output at every failed check. Without one: the words of the author, of a document or of a standard that rule out the output at a failed check, for exactly what the plan sent.' },
    root_cause: { type: 'string', maxLength: 80, description: 'With a fault, for the user: one short Chinese sentence, of about 30 characters, that states one fact, the one that made the case fail, in words the user knows, and no second cause. The plan is called 自动化用例 there. Empty where the plan has no fault.' },
  },
} as const;

/**
 * An answer. `work`: the plan it is about, by what that sends and checks (same-plan.ts). `step`: the step at fault by its name, with the lines that show it; without one the plan has none. `named`: the answer named that step of the plan, and nothing that
 * it quotes was found, the second time too. It counts for nothing then, and the report says so. An answer that names no step of the plan names no fault.
 */
export interface PlanFault { work: string; step?: string; lines?: string[]; why?: string; root_cause?: string; named?: string }
type Case = { k: string; plan: { index: string } };
const digest = (work: string): string => createHash('sha256').update(work).digest('hex');
const kept = (c: Case): string => join('cases', c.k, PLAN_FAULT_DIRECTORY, 'answers.json');
const answersOf = async (c: Case): Promise<PlanFault[]> => { try { const value: unknown = JSON.parse(await readFile(kept(c), 'utf8')); return Array.isArray(value) ? value.filter(isRecord) as unknown as PlanFault[] : []; } catch { return []; } };
/** The answer on this plan of a case. Undefined where nobody has given one. */
export const faultSaid = async (c: Case, work: string): Promise<PlanFault | undefined> => (await answersOf(c)).findLast((one) => one.work === digest(work));

/** Every text in a value. */
export const strings = (value: unknown): string[] => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(strings) : isRecord(value) ? Object.values(value).flatMap(strings) : []);
/** A line as it stands in a plan or an output, without what the task shows before it: its number there, the name and the second of a step and its call, and the words around what a check looks for. */
function bare(line: string): { text: string; check?: true } {
  const said = line.trim().replace(/^`+|`+$/g, '').replace(/^\d+\s*[|:\t]\s?/, '').replace(/^(?:step )?\S+\s+(?:\d+ s\s+)?(?=[A-Za-z][\w-]*\.\w+: )/, '').replace(/^[A-Za-z][\w-]*\.\w+: /, ''), check = /^(?:- )?(?:step \S+?,? )?(?:check )?(?:absence of )?("(?:[^"\\]|\\.)*")/.exec(said);
  if (check) try { return { text: oneLine(String(JSON.parse(check[1]!))), check: true }; } catch { /* It is no check, and stands as it is. */ }
  return { text: oneLine(said) };
}
/** The same in the form of a text and not of a file, in which a quotation mark has a sign before it. */
const unescaped = (text: string): string => text.replaceAll('\\"', '"').replaceAll('\\\\', '\\');
/**
 * Keeps an answer. `runs`: those of the plan, the last failed one last; `outputs`: what came back in them; `shown`: what the task shows of both (runsShown of analyst-task.ts), for a line that is copied from there is one of them in whatever form it
 * stands there; `author`: what the author wrote. An answer that names a step which the plan has not, or quotes nothing that is found, is not kept but for the last one that is asked for: `unfound` says what was not found.
 */
export async function keepFault(c: Case, answer: unknown, { runs, outputs, shown = '', author, last = true }: { runs: readonly Run[]; outputs: readonly string[]; shown?: string; author: readonly string[]; last?: boolean }): Promise<PlanFault | { unfound: string }> {
  const { steps, plan, work } = runs.at(-1)!, sent: unknown = JSON.parse(await readFile(plan, 'utf8')), said = isRecord(answer) ? answer : {}, text = (key: string): string => (typeof said[key] === 'string' ? said[key].trim() : ''), given = namesNone(text('step')) ? '' : text('step');
  const name = (given.replace(/^step\s+/i, '').split(/\s+/)[0] ?? '').replace(/[:,]+$/, ''), step = steps.find((one) => name !== '' && (one.own ?? one.name) === name);
  const all = [...strings(sent), JSON.stringify(sent), ...(parsePriorPlanSnapshot(sent, new Set(), 'the plan that ran').texts ?? []).map((one) => one.text), ...steps.flatMap((one) => [one.line, ...one.checks.map(saysOf)]), ...outputs, shown].map(oneLine);
  const quoted = (Array.isArray(said.lines) ? said.lines : []).filter((line): line is string => typeof line === 'string'), lines = quoted.filter((line) => { const { text: own, check } = bare(line), whole = oneLine(line.trim().replace(/^`+|`+$/g, '')); return [...(check || own.length > 3 ? [own, unescaped(own)] : []), ...(whole.length > 3 ? [whole] : [])].some((form) => all.some((one) => one.includes(form))); });
  const named = step && !lines.length ? step.own ?? step.name : undefined;
  if (given !== '' && !(step && lines.length) && !last) return { unfound: step ? `none of the lines that it quotes stands in the plan or in an output of its runs: ${clip(JSON.stringify(quoted), 1200)}` : `the plan has no step with the name ${JSON.stringify(clip(text('step'), 200))}` };
  // The user reads the sentence in the report, and a word of the compile's own workings says nothing there.
  const sentence = text('root_cause'), readable = /\p{Script=Han}/u.test(sentence) && !ownWordsOf(sentence, author).length && !planIdsIn(sentence, sent, author).length;
  const fault: PlanFault = { work: digest(work), ...(step && lines.length ? { step: step.own ?? step.name, lines, why: text('why'), root_cause: readable ? sentence : UNSAID } : { why: text('why'), ...(named === undefined ? {} : { named }) }) };
  await mkdir(dirname(kept(c)), { recursive: true });
  await replaceFile(kept(c), JSON.stringify([...await answersOf(c), fault], null, 2) + '\n');
  return fault;
}
/** What the user reads of a plan at fault where the answer has no sentence for him. */
const UNSAID = '自动化用例有错，没有改好。';
/**
 * What the reader said, in the place of the analysis that had laid the failure on the device: the next writer, the report and the count read it there. He is asked for no proposal, and none is written for him: `remedy`, which a note must have, says so by
 * NO_PROPOSAL (rework-history.ts). Of the program's own is only what the name of the step means (PLAN_FAULT_SCHEMA).
 */
export const faultNote = ({ step, lines = [], why, root_cause }: PlanFault): CaseNote => ({
  judged: `A model that read this plan, its runs and the documents says that the plan is at fault, and names step ${step}: that step is wrong, or one is missing before it.${lines.length ? ` The lines that it quotes: ${clip(lines.map((line) => JSON.stringify(oneLine(line))).join(', '), 900)}.` : ''}`,
  ...(why ? { cause: why } : {}), root_cause: root_cause ?? UNSAID, remedy: NO_PROPOSAL, evidence: lines.join('\n'), attribution: 'producer_error',
});
