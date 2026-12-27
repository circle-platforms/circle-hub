import type { ServiceFact } from './bed.ts';
import { isRecord } from './text.ts';
import { branchNotesOf, quotedFrom, saidOfLines } from './branch-notes.ts';
import { validContext, validParts, type AuthoredContext } from './execution-context.ts';
import { managedSession, type ManagedSession } from './managed-sessions.ts';
import { addressKey } from './manifest.ts';
import { PLAN_DATA } from './refusal-form.ts';
import type { ExecutionCriterion } from './runner-version.ts';
import {
  earlierBriefDigest as genericEarlierBriefDigest, fidelityBrief as genericFidelityBrief, fidelityProblems as genericFidelityProblems, fidelityState as genericFidelityState,
  uncoveredAuthorStep as genericUncoveredAuthorStep,
  type AuditScope, type AuthorStep, type AuthorStepCoverage, type EarlierBrief, type FidelityBrief, type FidelityState,
} from './generated/skills/case-fidelity/fidelity-audit/index.ts';

export * from './generated/skills/case-fidelity/fidelity-audit/index.ts';

/** Only the immutable item supplies the path, including for a late recomposition. */
export function authorPath(fields: unknown): string[] | undefined {
  const path = isRecord(fields) ? fields.path : undefined;
  return Array.isArray(path) && path.length && path.every(node => typeof node === 'string') ? path : undefined;
}

export interface FidelityScope extends AuthoredContext {
  path?: string[];
  notes?: AuditScope['notes'];
  execution_contexts?: readonly ManagedSession[];
  execution_criteria?: readonly ExecutionCriterion[];
  services?: readonly ServiceFact[];
}

export function fidelityScope(fields: unknown, run?: unknown): FidelityScope {
  const context = isRecord(fields) ? fields.execution_context : undefined;
  const groups = isRecord(run) && Array.isArray(run.groups) ? run.groups : [];
  const group = groups.find(row => isRecord(row) && row.kind === 'case-compile'), notes = branchNotesOf(fields).map(({ below, text }) => ({ below, text }));
  return {
    path: authorPath(fields),
    ...(notes.length ? { notes } : {}),
    ...(context !== undefined ? { execution_context: validContext(context) || validParts(context) ? context : null } : {}),
    ...(Array.isArray(group?.execution_contexts) ? { execution_contexts: group.execution_contexts } : {}),
    ...(Array.isArray(group?.execution_criteria) ? { execution_criteria: group.execution_criteria } : {}),
    ...(Array.isArray(group?.services) ? { services: group.services } : {}),
  };
}

type BoundCheck = NonNullable<AuditScope['checks']> extends ReadonlyMap<number, ReadonlyArray<infer Check>> ? Check : never;
/** What the runner checks where the plan binds an expectation to a registered check in the place of an assertion, by the block whose call it reads. */
function boundChecks(original: unknown, plan: Record<string, unknown>, blocks: ReadonlyArray<Record<string, unknown>>, criteria: readonly ExecutionCriterion[]): Map<number, BoundCheck[]> {
  const trace = isRecord(original) && isRecord(original.traceability) ? original.traceability : {}, atoms = Array.isArray(trace.source_atoms) ? trace.source_atoms.filter(isRecord) : [];
  const out = new Map<number, BoundCheck[]>();
  // A comparison of two captures runs nothing, so it is no step of the plan.
  const steps = blocks.flatMap((block, i) => (block.kind === 'CAPTURE_COMPARE' ? [] : [{ index: i + 1, call: isRecord(block.call) ? block.call : block }]));
  for (const row of Array.isArray(plan.execution_requirements) ? plan.execution_requirements.filter(isRecord) : []) {
    const step = steps[Number(row.after) - 1], found = step && criteria.find((one) => one.id === row.criterion && one.calls.includes(`${step.call.object}.${step.call.method}`));
    if (!step || !found) continue;
    // The plan binds the check to a cell of the source, which may have several sentences.
    const serves = atoms.flatMap((atom) => (atom.kind === 'expectation' && atom.quote_ref === row.expectation && typeof atom.id === 'string' ? [atom.id] : []));
    out.set(step.index, [...(out.get(step.index) ?? []), { text: `${found.id}, a check of the runner on the result of this call: ${found.takes}`, ...(serves.length ? { expectation: serves[0]!, serves } : {}) }]);
  }
  return out;
}

/**
 * The services that commands go to, a line for each with what a command has from there. An address with a port, or with the scheme of a URL, names a service of that address; an address alone may be meant for
 * anything on that host.
 */
export function servicesReached(services: readonly ServiceFact[], commands: readonly string[]): string[] {
  const known = new Set(services.map((one) => one.application)), reached = new Set<ServiceFact>();
  for (const line of commands) for (const one of services) for (let at = line.indexOf(one.ip); at >= 0; at = line.indexOf(one.ip, at + 1)) {
    const behind = line.slice(at + one.ip.length);
    if (/^[\d.]*\d/.test(behind) || /[\d.]$/.test(line.slice(0, at))) continue;
    const port = /^\]?:(\d+)/.exec(behind)?.[1], scheme = /([a-z]+):\/\/\S*$/.exec(line.slice(0, at))?.[1];
    if (port === undefined && scheme === undefined || port !== undefined && Number(port) !== one.port || scheme !== undefined && known.has(scheme) && scheme !== one.application) continue;
    reached.add(one);
  }
  return [...reached].map(({ application, name, ip, port, file, login, by_plan }) => `${application} service ${name} at ${ip}:${port}${file ? ` with the file ${file.path} (${file.bytes} bytes)` : ''}${login ? '; the executor logs in with the account and password of the service where a command carries no password' : ''}${by_plan ? '; the environment leaves it to the plan to set this service up, and nothing answers there before the steps of the plan have done so' : ''}`);
}

const unquoted = (line: string): string[] => (line.match(/"[^"]*"|\S+/g) ?? []).map((word) => word.replace(/^"|"$/g, ''));
/** The family of an address, or of a network written with its mask. */
const familyOf = (word: string): string | undefined => addressKey(word.replace(/\/\d{1,3}$/, ''))?.split(':')[0];
/**
 * What a command of the plan has in the place of an address of the author: both commands are the same word for word but for addresses and networks of one family. A plan that changes an address says so in its
 * replacements, but not every plan has said it, and a network was not among them. An address of the author that stands for several is left out.
 */
export function placedAddresses(authored: readonly string[], planned: readonly string[]): Array<{ from: string; to: string }> {
  const found = new Map<string, Set<string>>(), lines = planned.flatMap((text) => text.split('\n')).map(unquoted);
  for (const words of authored.flatMap((text) => text.split('\n')).map(unquoted)) for (const line of lines) {
    if (words.length < 2 || line.length !== words.length || words.every((word, i) => word === line[i])) continue;
    if (!words.every((word, i) => word === line[i] || familyOf(word) !== undefined && familyOf(word) === familyOf(line[i]!))) continue;
    words.forEach((word, i) => { if (familyOf(word) !== undefined) found.set(word, (found.get(word) ?? new Set()).add(line[i]!)); });
  }
  return [...found].flatMap(([from, to]) => (to.size === 1 && !to.has(from) ? [{ from, to: [...to][0]! }] : []));
}
/** The commands that the recomposition reads in the steps of the author. */
export const authoredCommands = (record: unknown): string[] => (isRecord(record) && isRecord(record.test_inputs) && Array.isArray(record.test_inputs.actions) ? record.test_inputs.actions.filter(isRecord) : []).flatMap((action) =>
  (isRecord(action.adaptation) && Array.isArray(action.adaptation.commands) ? action.adaptation.commands.filter((line): line is string => typeof line === 'string') : typeof action.text === 'string' ? [action.text] : []));

/**
 * Whether the judgment that a plan carries releases it today: it is of the very brief that an auditor would be given now, and it found no fault. One of a brief with other words, such as the question of an
 * earlier release, has answered another question.
 */
export const auditHolds = (brief: FidelityBrief, fidelity: unknown): boolean =>
  isRecord(fidelity) && fidelity.brief_sha256 === brief.brief_sha256 && fidelityProblems(brief, fidelity).problems.length === 0;

const decoded = (name: string): string => { try { return decodeURIComponent(name); } catch { return name; } };
/**
 * What an audit finds against a plan is advice: the auditor is a model, and only what a program can be sure of refuses a plan (the owner's decision of 2026-12-25). The writer gets it while the case has a round left. After that the plan goes to the
 * devices with what was found in it, and the report says so.
 */
const FOUND: ReadonlySet<string> = new Set(['scenario_changed', 'author_step_unrealized']);
export const isAdvice = ({ code }: { code: string }): boolean => FOUND.has(code);
/** Whether a plan has the judgment of an audit of today in it, whatever that found: it has the right form and is of the very brief that an auditor would be given now. */
export const isJudged = (brief: FidelityBrief, fidelity: unknown): boolean => isRecord(fidelity) && fidelity.brief_sha256 === brief.brief_sha256 && fidelityProblems(brief, fidelity).problems.every(isAdvice);
const NO_STEP = '（自动化用例里没有对应的步骤）', PASSES_ANYWAY = '（设备做错了，自动化用例也会通过）', HEAD = `测试步骤 [^\\s（：；]+(?:${NO_STEP}|${PASSES_ANYWAY})?`;
/**
 * What the audit in a plan found against it, for people: each test step with the reason in the auditor's own words. Undefined where it found nothing. A step is named by its place among the steps of the author: the ids
 * of the record count the title and the expected results too, and a judgment has one row for each step.
 */
export function adviceIn(plan: unknown): string | undefined {
  // The reason may speak of a step in the form in which the next finding begins (adviceHeads): it is joined to its sentence by a comma then.
  const reason = (row: Record<string, unknown>): string => String(row.rationale ?? '').trim().replaceAll(new RegExp(`；(?=${HEAD}：)`, 'gu'), '，');
  const fidelity = isRecord(plan) && isRecord(plan.fidelity) ? plan.fidelity : {}, judged = Array.isArray(fidelity.steps) ? fidelity.steps.filter(isRecord) : [], against = judged.filter((row) => row.verdict === 'changed' || row.verdict === 'unrealized');
  const place = stepPlaces(judged.map((row) => row.n));
  return against.map((row) => `测试步骤 ${place(row.n)}${row.verdict === 'unrealized' ? NO_STEP : row.model_judgment === undefined ? PASSES_ANYWAY : ''}：${reason(row)}`).join('；') || undefined;
}
/** The number of a test step among the steps of the author, by the ids of all the steps that were judged; an id of another form stays as it is. */
export function stepPlaces(ids: readonly unknown[]): (id: unknown) => string {
  const numbers = ids.map((id) => Number(/^a(\d+)$/.exec(String(id))?.[1])), placed = numbers.every(Number.isSafeInteger) ? numbers.toSorted((a, b) => a - b) : null;
  return (id) => (placed ? String(placed.indexOf(Number(String(id).slice(1))) + 1) : String(id));
}
/** The test steps that such a text names, each with the kind of the finding where it has one, without the words of the auditor: those are for the writer of the plan and name its blocks. */
export const adviceHeads = (advice: string): string[] => [...advice.matchAll(new RegExp(`(?:^|；)(${HEAD})：`, 'gu'))].map((found) => found[1]!);

/**
 * The place of a sentence for a reader who gets it alone: 3,799 of the 16,902 entries of one manual begin with “该功能”, “该命令” or “该参数”, and which one it is stands above them. The last two headings name it: one alone,
 * such as “配置示例”, stands in up to 43 sections there.
 */
function placeOf(reference: string): string {
  const path = /^tree:[0-9a-f]+\/([^@]+)/.exec(reference)?.[1];
  if (path === undefined) return 'a specification';
  const [area, ...names] = path.split('/').map(decoded);
  return area === 'commands' ? `command ${names.join(' ')}` : [area, names.slice(-2).join(' > ')].filter(Boolean).join(', ');
}
/**
 * The notes with what a record has for an auditor on their lines: the sentences of the sources that it quotes, and the sentences of the case that say otherwise. Its summary of a line is not among it. Neither is a sentence
 * of the author that it quotes: his words are in the brief as his, and no source says them.
 */
function notesWith(notes: AuditScope['notes'], record: unknown): AuditScope['notes'] {
  const map = isRecord(record) && isRecord(record.test_case_identifier) ? record.test_case_identifier.source_ref : undefined;
  return notes?.map((note) => ({ ...note, lines: saidOfLines([note], record).map(({ line, rows }) => {
    // Of several places that a row names one has the sentence (recompose-check.ts), and which one is not known here.
    const quotes = rows.flatMap((row) => { const places = [...new Set(quotedFrom(row, map).map(placeOf))]; return places.length ? [`${places.join('; or ')}: “${row.quote!.trim()}”`] : []; });
    return { line, quotes: [...new Set(quotes)], replaced_by: rows.flatMap((row) => row.replaced_by ?? []) };
  }) }));
}

/** The record and the scope of a case as the generic module takes them. Only the sessions selected by actual calls enter the audit. A claim in the recomposition is not an author's declaration. */
function asked(original: unknown, plan: unknown, scope: FidelityScope): [unknown, AuditScope] {
  const data = isRecord(plan) ? plan : {};
  const blocks = Array.isArray(data.blocks) && data.blocks.length ? data.blocks : Array.isArray(data.steps) ? data.steps : [];
  const sessions = new Map<number, { segment: string | null; identity: string }>();
  for (const [i, block] of blocks.filter(isRecord).entries()) {
    const call = isRecord(block.call) ? block.call : block;
    if (typeof call.object !== 'string' || typeof call.method !== 'string' || !isRecord(call.keywords) || typeof call.keywords.context !== 'string') continue;
    const session = managedSession(scope, call.object, call.method, call.keywords.context);
    if (session) sessions.set(i + 1, { segment: session.segment, identity: session.identity });
  }
  // The generic fidelity module takes a flat list of prerequisites. Keep its
  // evidence and its digest in step with the individual claims the writer saw.
  const source = isRecord(original) && Array.isArray(original.preconditions) &&
    original.preconditions.some(row => isRecord(row) && Array.isArray(row.parts))
    ? { ...original, preconditions: original.preconditions.flatMap(row =>
        isRecord(row) && Array.isArray(row.parts) ? row.parts : [row]) }
    : original;
  const commands = blocks.filter(isRecord).flatMap((block) => { const call = isRecord(block.call) ? block.call : block; return Array.isArray(call.args) ? call.args.filter((arg): arg is string => typeof arg === 'string') : []; });
  return [source, { path: scope.path, notes: notesWith(scope.notes, original), declared: scope.execution_context, sessions, checks: boundChecks(original, data, blocks.filter(isRecord), scope.execution_criteria ?? []), services: servicesReached(scope.services ?? [], commands),
    services_180: servicesReached((scope.services ?? []).map(({ by_plan: _untold, ...one }) => one), commands), placed: placedAddresses(authoredCommands(original), commands) }];
}
export function fidelityBrief(item: string, original: unknown, plan: unknown, scope: FidelityScope = {}): FidelityBrief | null {
  const [source, audited] = asked(original, plan, scope);
  return genericFidelityBrief(item, source, plan, audited);
}
/** What the checks of the program compare. */
export function fidelityState(item: string, original: unknown, plan: unknown, scope: FidelityScope = {}): FidelityState | null {
  const [source, audited] = asked(original, plan, scope);
  return genericFidelityState(item, source, plan, audited);
}
export function earlierBriefDigest(form: EarlierBrief, item: string, original: unknown, plan: unknown, scope: FidelityScope = {}): string | null {
  const [source, audited] = asked(original, plan, scope);
  return genericEarlierBriefDigest(form, item, source, plan, audited);
}

/** message is for the people who read the check on the Hub, english for the model that writes the plan. */
export function uncoveredAuthorStep(brief: FidelityState, coverage: AuthorStepCoverage, step: AuthorStep): { message: string; english: string } {
  return genericUncoveredAuthorStep(brief, coverage, step, {
    placePrefix: PLAN_DATA,
    refSourceHint: `\`author_step_refs\` 里只能写本条重组记录里测试步骤的编号：冻结条目文件 \`items/<序号>.json\`（里面的 \`id\` 是 ${brief.item}）的 \`/fields/recomposition/record/traceability/source_atoms\` 里 \`kind\` 为 \`action\` 的 \`id\``,
    refSourceEnglish: `Only the ids of the test steps in the recomposition record of this item go into \`author_step_refs\`: the \`id\` of each entry of \`kind\` \`action\` in \`/fields/recomposition/record/traceability/source_atoms\` of the frozen item file \`items/<n>.json\`, the one whose \`id\` is ${brief.item}`,
  });
}
/** What the self-check looks for in a refusal to name the steps of the writer's file there: the text that the writer gets. */
export const uncoveredAuthorStepText = (brief: FidelityState, coverage: AuthorStepCoverage, step: AuthorStep): string => uncoveredAuthorStep(brief, coverage, step).english;

export const fidelityProblems = (brief: FidelityBrief, fidelity: unknown) =>
  genericFidelityProblems(brief, fidelity, {
    missingMessage: '缺场景保真审计：用 `fidelity-brief` 算出这份自动化用例的简报，交给独立审核按简报规则逐条判断，再用 `fidelity-apply` 把结果并入自动化用例后再做脚本合并',
    staleHint: '自动化用例改过就重跑 `fidelity-brief`、重新审计、再用 `fidelity-apply` 并入结果',
  });
