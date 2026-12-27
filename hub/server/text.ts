// What the six tools say to a model, in English: the first text block of an answer. It says what the call came to, what is wrong and
// where, in short sentences; everything else is in the machine-readable answer beside it. The values given here went through forModel:
// what is still Chinese in them is a name, a source or what an older record says, and is quoted.
import { createHash } from 'node:crypto';
import type { DispatchNote } from '../dispatch/api.ts';
import type { SearchedPart } from '../knowledge/api.ts';
import { z } from 'zod';
import { formatCallErrorEnglish } from '../../contracts/generated/protocol.ts';
import { DELIVERY_DISPOSITION, isKnowledgeEntryStatus, type DeliveryDisposition, type KnowledgeEntryStatus, type KnowledgeSearchScope, type PermissionRole } from '../../contracts/generated/vocabulary.ts';
import type { Claim } from '../../contracts/src/claim.ts';
import type { ProtocolError } from '../../contracts/src/common.ts';
import { ItemProjection } from '../../contracts/src/run.ts';
import type { GetNodesOutput, ListTaskPacksOutput, ResolveReferenceOutput, StartRunOutput, SubmitResultOutput, UploadFileOutput } from '../../contracts/src/tools.ts';
import { DeliveryDispositions, StoredPartitionItem, StoredValidationResult, ValidationResult, isUnknownVerdict, type DeliveryCounts, type ItemResult, type RequirementResult } from '../../contracts/src/validation.ts';
import { toolLocalMinuteEnglish } from '../telemetry/api.ts';
import { callErrorCategoryOf } from './error-reasons.ts';
import { countOf, quoted } from '../../contracts/src/english.ts';
import { forModel, said } from './for-model.ts';
import { commandOf } from './admin-fixes.ts';
import { teamPath } from './console/routes.ts';

type ListOut = z.infer<typeof ListTaskPacksOutput>;
type UploadOut = z.infer<typeof UploadFileOutput>;
type StartOut = z.infer<typeof StartRunOutput>;
type NodesOut = z.infer<typeof GetNodesOutput>;
type Content = NonNullable<NodesOut['content']>;
type KnowledgeNode = NonNullable<NodesOut['nodes']>[number];
type ResolveOut = z.infer<typeof ResolveReferenceOutput>;
type SubmitOut = z.infer<typeof SubmitResultOutput>;

export interface TextContext {
  /** list_task_packs: the exact filters and absolute offset needed to continue the same list. */
  packList?: { offset: number; kind?: string; packId?: string };
  /** get_nodes with a reference: the page cursor the caller gave (made by pageCursor for an earlier page). */
  cursor?: string | null;
  /** The build of this exact root when the caller named its run. */
  build?: string;
  /** start_run: the validation result that answer.result names (a production run), so that its problems can be listed. */
  production?: ValidationResult | null;
  items?: readonly ItemProjection[];
  /** start_run: rec:<digest> of the run record; submit_result: rec:<digest> of the stored validation result, accepted or not. */
  record?: string | null;
  /** get_nodes with search: what was looked for and where, or `nowhere`. `entries` and `passages` (of the knowledge bases) are how many there are in all. */
  searchQuery?: { search: string; scope: KnowledgeSearchScope; paths?: readonly string[]; entries?: number; passages?: number; nowhere?: boolean };
  caller?: { role: PermissionRole };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
const recordsOf = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});

// ---------------------------------------------------------------- sentences

/** Line breaks of Unicode (UAX #14 mandatory breaks): CR LF, LF, CR, VT, FF, NEL, LINE and PARAGRAPH SEPARATOR. */
const BREAKS = new RegExp(`\r\n|[\n\r\v\f${String.fromCharCode(0x85, 0x2028, 0x2029)}]`, 'g');

/** A text on one line: every line break becomes a space. */
function oneLine(text: string): string {
  return text.replace(BREAKS, ' ');
}

/** A text of the answer as one sentence: quoted where it is not English, with a full stop where it has no end of its own. */
function sentence(text: string): string {
  const shown = said(text.trim());
  return shown === '' || /[.!?…:]$|^“.*”$/s.test(shown) ? shown : `${shown}.`;
}

/** Texts one after another as sentences, each once. */
const sentences = (texts: readonly string[]): string => [...new Set(texts.map((text) => text.trim()).filter((text) => text !== ''))].map(sentence).join(' ');
/** A value of the vocabulary in a sentence: its code, which is English, with spaces. */
const words = (code: string): string => code.replaceAll('_', ' ');

/** Equal lines once, with how often each came. */
function sayOnce(lines: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
  return [...counts].map(([line, count]) => (count > 1 ? `${line} (×${count})` : line));
}

// ---------------------------------------------------------------- errors

/** At most this many allowed values are written out; the answer's options hold the rest. */
const SHOWN_OPTIONS = 20;

/** What is wrong, where, what is missing and what is allowed there: the message of an error, its place when the message does not name it, its options. */
function errorFact(error: ProtocolError): string {
  const place = error.path === undefined || error.path === '' || error.message.includes(error.path) ? '' : ` (at ${error.path}).`;
  const fact = said(oneLine(error.message).trim());
  const parts = [place === '' ? sentence(fact) : `${fact.replace(/\.$/, '')}${place}`];
  if (error.missing !== undefined && !error.message.includes(error.missing)) parts.push(`Missing: ${sentence(oneLine(error.missing))}`);
  if (error.options !== undefined && error.options.length > 0) {
    const total = error.options_coverage?.total ?? error.options.length, shown = error.options.slice(0, SHOWN_OPTIONS), cut = total > shown.length;
    parts.push(`Allowed${cut ? ` (${shown.length} of ${total})` : ''}: ${shown.join(', ')}.`, ...(cut && error.options_coverage?.note ? [sentence(oneLine(error.options_coverage.note))] : []));
  }
  return parts.join(' ');
}

/** Errors as lines: one line each; those of one kind with the same next step share it, below their facts. */
function errorLines(errors: readonly ProtocolError[]): string[] {
  const groups = new Map<string, { category: ReturnType<typeof callErrorCategoryOf>; next: string; facts: string[]; rounds: number | undefined }>();
  for (const error of errors) {
    const category = callErrorCategoryOf(error.code), next = error.fix === undefined ? '' : oneLine(error.fix).trim();
    const key = `${category}\0${next}\0${error.rounds_left ?? ''}`;
    const group = groups.get(key) ?? { category, next, facts: [], rounds: error.rounds_left };
    group.facts.push(errorFact(error));
    groups.set(key, group);
  }
  return [...groups.values()].flatMap(({ category, next, facts, rounds }) => {
    // Some refusals give the same words as the fact and as the next step. They are compared as they were written: `sentence` quotes what holds Chinese.
    const unique = sayOnce(facts), step = next === '' || facts.every((fact) => fact.includes(next.replace(/\.$/, ''))) ? '' : `Next: ${sentence(next)}`, left = rounds === undefined ? '' : `Submissions left: ${rounds}.`;
    const head = category === null ? '' : formatCallErrorEnglish(category, '');
    if (unique.length === 1) return [[head, unique[0], step, left].filter((part) => part !== '').join(' ')];
    return [...(head === '' ? [] : [head]), ...unique.map((fact) => `- ${fact}`), ...[step, left].filter((part) => part !== '')];
  });
}

const errorText = (v: { errors: readonly ProtocolError[] }): string => errorLines(v.errors).join('\n');

/** The errors of a hand-in: those of one item under its name, but none of an item whose result the answer states already. */
function submissionErrors(errors: readonly ProtocolError[], items: readonly ItemProjection[], stated: ReadonlySet<string>): string[] {
  const lines: string[] = [], byItem = new Map<string, ProtocolError[]>();
  for (const error of errors) if (error.item !== undefined && !stated.has(error.item)) byItem.set(error.item, [...(byItem.get(error.item) ?? []), error]);
  lines.push(...errorLines(errors.filter((error) => error.item === undefined)));
  for (const [id, own] of byItem) {
    const [first, ...more] = errorLines(own), name = itemName(items.find((item) => item.id === id), id, '');
    lines.push(...(more.length === 0 ? [`${name}: ${first}`] : [`${name}:`, first!, ...more]));
  }
  return lines;
}

// ---------------------------------------------------------------- page cursors (get_nodes with a reference)

const CURSOR = /^(0|[1-9][0-9]{0,8})(?:\.([1-9][0-9]{0,8}))?-([0-9a-f]{12})$/;
const bindingOf = (reference: string): string => createHash('sha256').update(reference).digest('hex').slice(0, 12);

/**
 * The cursor of the page of a reference's content that starts at line `line` (0-based) and, inside a line longer than a
 * page, at UTF-16 offset `offset` of it: bound to that (canonical) reference.
 */
export function pageCursor(reference: string, line: number, offset = 0): string {
  return `${line}${offset > 0 ? `.${offset}` : ''}-${bindingOf(reference)}`;
}

/** Where a page cursor starts, or null when it was not made for this (canonical) reference. */
function cursorPosition(reference: string, cursor: string): { line: number; offset: number } | null {
  const match = CURSOR.exec(cursor);
  if (match === null || match[3] !== bindingOf(reference)) return null;
  return { line: Number(match[1]), offset: match[2] === undefined ? 0 : Number(match[2]) };
}

/** Why a cursor cannot page the content of this reference, or null when it can. */
export function pageCursorProblem(reference: string, cursor: string): string | null {
  return cursorPosition(reference, cursor) === null ? 'The cursor is no page position of this reference' : null;
}

// ---------------------------------------------------------------- list_task_packs

function listText(v: ListOut, context: TextContext): string {
  if (v.call_result === 'error') return errorText(v);
  const index = v.index ?? v.packs;
  const capabilities = (v as ListOut & { member_capabilities?: { workflows?: readonly unknown[]; skills?: readonly unknown[]; unassigned_workflows_count?: number } }).member_capabilities;
  const admin = context.caller?.role === 'admin';
  const lines: string[] = [], { kind, packId } = context.packList ?? {};
  const kinds = kind !== undefined ? [kind] : packId !== undefined ? [...new Set(index.map((pack) => pack.kind))] : [];
  const counted = kinds.length === 1 ? countOf(index.length, kinds[0]!) : countOf(index.length, 'workflow or skill', 'workflows and skills');
  // What was asked for by its id, or as another kind than workflows, says nothing of how many the account can use: also where nothing was found.
  if (packId !== undefined || kind !== undefined && kind !== 'workflow') lines.push(`${counted} found.`);
  else {
    lines.push(`You can use ${counted}.`);
    const unassigned = capabilities?.unassigned_workflows_count ?? 0;
    if (unassigned > 0) lines.push(`${unassigned} more ${unassigned === 1 ? 'is' : 'are'} not assigned to you, and the names are not listed.${admin ? ` ${commandOf('pack.assign')} or the console page ${teamPath()} assigns them.` : ''}`);
    if (index.length === 0 || capabilities?.workflows?.length === 0 && capabilities.skills?.length === 0) lines.push('An administrator has to add the account to a team or assign a workflow to it.');
  }
  // Every choice is in the answer whatever the offset; a pack whose details follow is named there.
  const detailed = new Set(v.packs.map((pack) => pack.pack));
  for (const row of index) if (!detailed.has(row.pack)) lines.push(`- ${row.pack} (${row.kind}): ${quoted(row.title)}`);
  for (const pack of v.packs) {
    lines.push(`- ${pack.pack} (${pack.kind}): ${quoted(pack.title)}. ${sentence(pack.description)}`);
    if (pack.products.length > 0) lines.push(`  Products: ${pack.products.join(', ')}.`);
    for (const input of pack.inputs) lines.push(`  Input ${input.slot} (${input.required ? 'required' : 'optional'}): ${sentence(input.description)}`);
    for (const parameter of pack.parameters) lines.push(`  Parameter ${parameter.name} (${parameter.required ? 'required' : 'optional'}): ${sentence(parameter.description)}`);
    if (pack.local_tools) lines.push(`  It ships ${countOf(pack.local_tools.count, 'file')} for the client.`);
    if (pack.engines?.circle) lines.push(`  It needs Circle ${pack.engines.circle} or later.`);
  }
  for (const observation of v.context?.observations ?? []) lines.push(environmentLine(observation.label, observation.build, observation.observed_at));
  if (v.context_unread) lines.push('The bookings and the builds on the devices could not be read. The reason is in the call log of the Hub, which an administrator can read.');
  return lines.join('\n');
}

const environmentLine = (label: string, build: string | null, at: string | undefined): string =>
  `Environment ${quoted(label)}: ${build === null ? 'the build is not known' : `build ${build}`}${at === undefined ? '' : `, read ${toolLocalMinuteEnglish(at)}`}.`;

// ---------------------------------------------------------------- upload_file

function uploadText(v: UploadOut): string {
  if (v.call_result === 'error') return errorText(v);
  if (v.memory_write) return v.memory_write.unchanged ? 'The memory is stored already, with the same content.' : 'The memory is saved.';
  if (v.memory_share) return v.memory_share.share === undefined ? 'The memory can be shared. It is not shared yet.' : 'The memory is shared.';
  if (v.share) return `The entry is in the public space now${v.share.reference === null ? '' : `: ${v.share.reference}`}. The personal entry stays.`;
  if (v.withdrawn_reference) return `Withdrawn: ${v.withdrawn_reference}`;
  if (v.personal_entry) return `The entry is saved in your personal space: ${v.personal_entry.reference}`;
  return `Uploaded, ${countOf(v.size ?? 0, 'byte')}: ${v.reference}`;
}

// ---------------------------------------------------------------- items and claims

/** How an answer names one item: the id a hand-in repeats, then the number and the title of its case where it has them, else its label. */
function itemName(item: ItemProjection | undefined, id: string, label: string): string {
  const number = item?.fields.autoid ?? item?.fields.case_id, titled = item?.fields.title;
  const title = typeof titled === 'string' && titled !== '' ? titled : label || (item?.label ?? '');
  const numbered = (typeof number === 'string' || typeof number === 'number') && String(number) !== id ? `, case ${number}` : '';
  return `Item ${id}${numbered}${title === '' || title === id || title === String(number) ? '' : ` ${quoted(title)}`}`;
}

function itemSummary(item: ItemProjection): string {
  const counts = recordsOf(recordsOf(item.fields.review_counts).total);
  if (typeof counts.cases === 'number' && typeof counts.affectedCases === 'number' && typeof counts.findings === 'number') return `${countOf(counts.cases, 'test case')} checked, ${counts.affectedCases} with problems, ${countOf(counts.findings, 'problem')}${typeof counts.suggestions === 'number' ? `, ${countOf(counts.suggestions, 'suggestion')}` : ''}.`;
  return sentence(item.summary ?? '');
}

/** A check of the pack that is sure of its finding although it gives no verdict (statement.data.determination). */
const determinedError = (claim: Claim): boolean => isRecord(claim.statement.data) && claim.statement.data.determination === 'error';
const madeByModel = (claim: Claim): boolean => claim.qualifier.epistemic === 'model_judgment' || claim.warrant.producer === 'model';
const readInPart = (claim: Claim): boolean => claim.qualifier.coverage?.complete === false || claim.qualifier.marks.includes('partial');
const against = (claim: Claim): boolean => claim.statement.verdict === 'fail' || determinedError(claim);
const undecided = (claim: Claim): boolean => claim.validity.status !== 'valid' || claim.statement.verdict === 'inconc' || claim.statement.verdict === 'error' || claim.statement.verdict === 'none';
/** What a claim says, after the place in the hand-in it is about. */
const stated = (claim: Claim): string => (claim.pointer === undefined || claim.pointer === '' || claim.statement.text.includes(claim.pointer) ? sentence(claim.statement.text) : `${claim.pointer}: ${sentence(claim.statement.text)}`);
const inBrackets = (codes: readonly string[]): string => (codes.length === 0 ? '' : ` (${[...new Set(codes)].map(words).join(', ')})`);
const READ_IN_PART = 'The sources were read only in part.';
const MODEL_JUDGEMENT = 'A model judged this. Nobody has confirmed it.';

/** The exact words a claim rests on, where the claim does not say them itself. */
function evidence(claims: readonly Claim[]): string[] {
  const shown = claims.map((claim) => claim.statement.text).join('\n');
  const texts = [...new Set(claims.flatMap((claim) => (claim.resolutions ?? []).filter((value) => !value.references.includes(value.text)).map((value) => value.text)))].filter((text) => !shown.includes(text));
  return texts.length === 0 ? [] : [`Evidence: ${texts.map(quoted).join(', ')}.`];
}

/** One claim that belongs to no item, as a line. */
function claimLine(claim: Claim): string {
  const verdict = claim.statement.verdict;
  const head = claim.validity.status !== 'valid' ? `No longer valid${inBrackets([claim.validity.status])}: `
    : undecided(claim) ? `No conclusion${inBrackets(claim.statement.reason === undefined ? [] : [claim.statement.reason])}: `
    : against(claim) ? 'Failed: ' : verdict === 'pass' ? 'Passed: ' : '';
  return [`${head}${stated(claim)}`, ...(readInPart(claim) ? [READ_IN_PART] : []), ...evidence([claim]), ...(madeByModel(claim) ? [MODEL_JUDGEMENT] : [])].join(' ');
}

/** What the check of one requirement came to and why; nothing where it is satisfied and nothing speaks against it. */
function requirementSentences(requirement: RequirementResult, running: boolean): string[] {
  const { claims, status, unsatisfied_reason: why } = requirement;
  const open = requirement.layers.filter((layer) => isUnknownVerdict(layer)), missed = requirement.layers.filter((layer) => layer.verdict !== 'pass');
  if (running && missed.length > 0 && missed.every((layer) => layer.layer === 'dynamic' && isUnknownVerdict(layer)) && !claims.some(against)) return ['Running on the devices, no result yet.'];
  const speaking = claims.filter((claim) => against(claim) || undecided(claim));
  if (status === 'satisfied' && open.length === 0 && speaking.length === 0) return [];
  const lapsed = claims.flatMap((claim) => (claim.validity.status === 'valid' ? [] : [claim.validity.status]));
  const state = why === 'outcome_mismatch' || status === 'unsatisfied' && claims.some(against) || claims.some(determinedError) ? 'failed'
    : lapsed.length > 0 ? `no longer valid${inBrackets(lapsed)}`
    : status === 'satisfied' && open.length === 0 ? 'satisfied, with a finding that does not block'
    : status === 'unsatisfied' ? `not satisfied${inBrackets([why!])}` : `no conclusion${inBrackets(open.flatMap((layer) => layer.reason ?? []))}`;
  // A requirement can miss its expectation although no claim of it fails: then the claim that its layer names says what was found.
  const code = requirement.layers.find((layer) => layer.code !== undefined)?.code;
  const found = speaking.length > 0 ? speaking : claims.filter((claim) => code !== undefined && claim.statement.code === code).concat(claims).slice(0, 1);
  const texts = new Set(found.map((claim) => claim.statement.text));
  return [`Requirement ${requirement.requirement}: ${state}.`, ...new Set(found.map(stated)), sentences(missed.flatMap((layer) => (layer.missing === undefined || texts.has(layer.missing) ? [] : [layer.missing])))];
}

/** Where the result has put one item, and why: its requirements that are not satisfied, or what its checks found. */
function itemLine({ item, partition }: Placed, original: ItemProjection | undefined, running = false): string {
  const claims = item.requirements.flatMap((requirement) => requirement.claims);
  const problems = item.requirements.flatMap((requirement) => requirementSentences(requirement, running));
  const parts = [`${itemName(original, item.item, item.label)}: ${words(partition)}${'reason' in item ? inBrackets([item.reason]) : ''}.`];
  parts.push(...new Set(problems.length > 0 ? problems : claims.map(stated)));
  if (claims.some(readInPart)) parts.push(READ_IN_PART);
  if (item.skip_reason !== undefined && !parts.some((part) => part.includes(item.skip_reason!))) parts.push(`Reason given: ${sentence(item.skip_reason)}`);
  parts.push(...evidence(claims));
  if (claims.some(madeByModel)) parts.push(MODEL_JUDGEMENT);
  for (const change of item.replaced_criteria ?? []) parts.push(`Its requirement was changed from ${quoted(change.old)} to ${quoted(change.new)}.`);
  return parts.filter((part) => part !== '').join(' ');
}

interface Placed { partition: DeliveryDisposition; item: ItemResult }
/** Items in partition order. */
const itemsOf = (partitions: DeliveryDispositions): Placed[] => DELIVERY_DISPOSITION.flatMap((partition) => partitions[partition].map((item) => ({ partition, item })));

function resultLines(result: ValidationResult, originals: readonly ItemProjection[], running = false): string[] {
  const items = new Map(originals.map((item) => [item.id, item]));
  const lines = itemsOf(result.partitions).map((placed) => itemLine(placed, items.get(placed.item.item), running));
  return result.acceptance === 'accepted' && lines.length === 0 ? ['There is nothing to check.'] : lines;
}

/** How many items a result has and how many of them are in each partition; an item without a conclusion is no failed one. */
function countsSentence(counts: DeliveryCounts): string {
  const total = DELIVERY_DISPOSITION.reduce((sum, disposition) => sum + counts[disposition], 0);
  if (total === 0) return '';
  const placed = DELIVERY_DISPOSITION.filter((disposition) => counts[disposition] > 0).map((disposition) => `${counts[disposition]} ${words(disposition)}`);
  return `${countOf(total, 'item')}: ${placed.join(', ')}.${counts.unknown > 0 ? ` ${counts.unknown} of them without a conclusion.` : ''}`;
}

// ---------------------------------------------------------------- start_run

/** A line a device printed, with its control characters made visible. */
const visibly = (line: string): string => line.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, (control) => `\\x${control.charCodeAt(0).toString(16).padStart(2, '0')}`);

function printed(claim: Claim, field: 'help' | 'output'): string[] {
  const text = claim.statement.data?.[field];
  return [claimLine(claim), ...(typeof text === 'string' ? ['The device printed:', ...text.split(/\r\n|\r|\n/).map(visibly)] : [])];
}

function startText(v: StartOut, context: TextContext): string {
  if (v.call_result === 'error' || v.run === undefined) return errorText(v);
  const run = v.run;
  if (v.done !== undefined && v.done.length > 0) return [`Run ${run.run} is done.`, ...v.done.map(sentence)].join('\n');
  const reading = run.items.length === 0 && run.sources.length > 0;
  const pending = !!v.feeding_pending?.length;
  const lines = [reading ? 'The Hub opened the sources.' : `Run ${run.run} is open.`, ...(v.notices ?? []).map(sentence)];
  if (run.build !== undefined) lines[0] += ` It reads build ${run.build}.`;
  if (context.production !== undefined && context.production !== null) {
    if (v.result !== undefined) lines.push(`The Hub has checked it: ${v.result.reference}. ${countsSentence(v.result.counts)}`.trim());
    lines.push(...resultLines(context.production, run.items), ...context.production.cross_item.map(claimLine));
  } else {
    lines.push(run.items.length === 0 ? 'It has no items.' : `${countOf(run.items.length, 'item')} to check:`, ...run.items.map((item) => `- ${itemName(item, item.id, item.label)}. ${itemSummary(item)}`.trimEnd()));
  }
  for (const source of run.sources) {
    const name = source.label?.trim() ? quoted(source.label) : source.external ?? 'The source';
    if (source.coverage?.complete === false) lines.push(`${name} was read only in part.${source.coverage.note ? ' ' + sentence(oneLine(source.coverage.note)) : ''}`);
    else if (reading && source.coverage?.complete && !pending) lines.push(`${name} was read in full.`);
    else if (reading) lines.push(`${name} was received. The Hub could not confirm a complete read.`);
  }
  if (pending) lines.push('The Hub is still processing some of the material.');
  for (const gap of v.source_context?.unavailable ?? []) lines.push(`Not readable, so the run has it not: ${gap.external} (${words(gap.role)}).`);
  for (const change of run.criterion_changes ?? []) {
    const state = change.superseded_by ? 'a newer proposal has taken its place' : change.accepted === true ? 'accepted' : change.accepted === false ? `refused. ${sentence(change.reason ?? '')}` : change.expired ? 'expired without an answer' : 'not decided yet';
    lines.push(`${itemName(run.items.find((item) => item.id === change.item), change.item, '')}: a changed requirement was proposed, ${quoted(change.assertion)}: ${sentence(state)} Next: ${sentence(change.next_action)}`);
  }
  for (const observation of run.device_observations ?? []) {
    const data = observation.statement.data;
    if (typeof data?.label === 'string' && data.kind !== 'no_command_devices' && observation.validity.status === 'valid') lines.push(environmentLine(data.label, typeof data.build === 'string' ? data.build : null, observation.qualifier.collected_at));
    else lines.push(claimLine(observation));
  }
  if (run.device_help?.length || run.device_reads?.length) lines.push('What a device printed is for reference. It is no ground for an expected result.');
  for (const claim of run.device_help ?? []) lines.push(...printed(claim, 'help'));
  for (const claim of run.device_reads ?? []) lines.push(...printed(claim, 'output'));
  return lines.join('\n');
}

// ---------------------------------------------------------------- get_nodes

const nodeLines = (node: KnowledgeNode): string[] => {
  const lines = [node.path === '/' || node.path.endsWith(`/${node.name}`) ? node.path : `${node.path}: ${node.name}`];
  for (const entry of node.entries) lines.push(`  ${quoted(entry.statement)}`, ...(entry.grounds ?? []).map((ground) => `  Ground: ${quoted(ground.quotation)}`));
  for (const view of node.contributions ?? []) {
    const contribution = view.contribution;
    if (contribution === undefined) lines.push('  A contribution is not shown here. Read on to get it.');
    else if (!('statement' in contribution)) lines.push(`  The text of a contribution cannot be read.${view.note === null ? '' : ` ${sentence(view.note)}`}`);
    else {
      const feeding = contribution.feeding;
      const contradicts = contribution.relation?.kind === 'contradicts' || feeding && 'relations' in feeding && feeding.relations?.some((relation) => relation.kind === 'contradicts');
      lines.push(`  Contribution of a model, not confirmed: ${quoted(contribution.statement)} Source: ${quoted(contribution.source.quote)}`
        + (view.status === 'valid' ? '' : ` No longer valid (${words(view.status)}).`)
        + (feeding && 'device' in feeding && feeding.device ? ` Seen on ${feeding.device}${'bed' in feeding && feeding.bed ? `, ${feeding.bed}` : ''}.` : '')
        + (contradicts ? ' It contradicts another source.' : ''));
    }
  }
  if (node.children.length > 0) lines.push(`  Below it: ${node.children.map((child) => child.name).join(', ')}`);
  if (node.backlinks) {
    const { total, entries } = node.backlinks;
    lines.push(`  ${countOf(total ?? entries.length, 'related entry', 'related entries')}${total !== null && entries.length < total ? `, ${entries.length} shown here` : ''}.`, ...entries.map((link) => `  - ${quoted(link.summary)}`));
  }
  return lines;
};

const MEMORY_NOTE = 'Memory is for reference. It is no source and no ground of a check.';
const ENTRY_STATE = {
  verified: null, unverified: null,
  withdrawn: 'This entry was withdrawn, or its grounds were. What follows is the stored text:',
  superseded: 'A newer entry has taken the place of this one. What follows is the stored text:',
} as const satisfies Record<KnowledgeEntryStatus, string | null>;

function observationText(result: NonNullable<NodesOut['observability']>): string {
  if ('calls' in result) return [
    `${countOf(result.calls.length, 'call')}${result.next ? ', and there are more: read on with next' : ''}.`,
    ...result.calls.map((call) => [toolLocalMinuteEnglish(call.at), oneLine(call.tool), call.call_result, ...(call.error_code ? [call.error_code] : []), `${call.duration_ms} ms`, ...(call.acceptance ? [words(call.acceptance)] : [])].join(', ')),
  ].join('\n');
  const detail = result.trace;
  if (!detail) return 'No step of this call was found: it is no call of this account, or it is older than the log.';
  type Step = (typeof detail.roots)[number];
  const lines: string[] = [];
  const append = (node: Step, depth: number): void => {
    lines.push(`${'  '.repeat(Math.min(5, depth))}${[oneLine(node.name), `${node.duration_ms} ms`, ...(node.level === 'default' ? [] : [node.level]), ...Object.entries(node.usage).map(([name, value]) => `${name} ${value}`)].join(', ')}`);
    for (const child of node.children) append(child, depth + 1);
  };
  for (const root of detail.roots) append(root, 0);
  return [`${countOf(lines.length, 'step')} of this call${detail.truncated ? '. There are more than can be read' : ''}.`, ...lines].join('\n');
}

/** The sources of the reader's own bases that belong to the version, said as what they are: his, and not the released manual. */
function supplementLines(supplements: NonNullable<NodesOut['supplements']>): string[] {
  return supplements.flatMap((supplement) => {
    const base = `the knowledge base ${quoted(supplement.title)}, which the reader added to this version`;
    if (supplement.sources.length === 0) return [`There is nothing to read now in ${base}.`];
    return supplement.sources.flatMap((source) => source.text === null
      ? [`${quoted(source.label)} of ${base}, cannot be read now.${source.unread === null ? '' : ` ${sentence(source.unread)}`}`]
      : [`${quoted(source.label)} of ${base}. It is not the released manual${source.truncated ? ', and this is only its start' : ''}:`, source.text]);
  });
}

const PLACES = { team: 'the public space', personal: 'the personal space', shared: 'what is shared with the account' } as const satisfies Partial<Record<KnowledgeSearchScope, string>>;
/** The spaces in the order in which they are named. */
const SPACES = Object.keys(PLACES) as Array<keyof typeof PLACES>;

/** The spaces of a scope in a sentence. `withoutPersonal`: the personal space is not at the Hub, and nothing was looked for in it. */
export function placesOf(scope: KnowledgeSearchScope, withoutPersonal = false): string {
  const places = (scope === 'all' ? SPACES : [scope]).filter((place) => !(withoutPersonal && place === 'personal')).map((place) => PLACES[place]);
  return places.length < 2 ? places.join('') : `${places.slice(0, -1).join(', ')} and ${places.at(-1)!}`;
}

/** The parts of the knowledge a search went through, each with how many of its entries hold the words. A part that is not named was not searched. `passages`: those of the knowledge bases, where they were searched. */
export function searchedNote(searched: readonly SearchedPart[], account: string, passages?: number): string {
  const lines = searched.flatMap(({ line, entries }) => (line === null ? [] : [`${said(line)} ${entries}`]));
  const spaces = SPACES.flatMap((place) => {
    const parts = searched.filter(({ line, space }) => line === null && place === (space === 'team' ? 'team' : space === account ? 'personal' : 'shared'));
    return parts.length === 0 ? [] : [`${PLACES[place]}${place === 'team' ? ' outside the version lines' : ''} ${parts.reduce((sum, { entries }) => sum + entries, 0)}`];
  });
  return `Searched, with the number of entries found: ${[...lines, ...spaces, ...(passages === undefined ? [] : [`the knowledge bases of the account ${passages}`])].join(', ')}`;
}

function searchText(v: NodesOut, matches: NonNullable<NodesOut['matches']>, context: TextContext): string {
  const query = context.searchQuery, entries = query?.entries ?? matches.length, passages = query?.passages ?? 0, all = entries + passages;
  const words = query === undefined ? '' : ` for ${quoted(query.search)}${query.paths === undefined ? '' : ` at or below ${query.paths.map(said).join(', ')}`}`;
  // Where a part of the scope was not searched, the numbers are those of the others.
  const where = query === undefined ? '' : ` in ${v.coverage !== undefined && v.coverage.total === undefined ? 'what was searched' : placesOf(query.scope)}`;
  const head = all === 0 ? `Nothing found${words}${where}.`
    : `${countOf(entries, 'entry', 'entries')} found${words}${where}${passages > 0 ? `, and ${countOf(passages, 'passage')} in the knowledge bases of the account` : ''}.${matches.length < all ? ` ${matches.length} of them ${matches.length === 1 ? 'is' : 'are'} listed here.` : ''} They are leads, and no evidence of a task.`;
  return [
    ...(query?.nowhere === true ? [] : [head]),
    ...(v.coverage?.note ? [sentence(v.coverage.note)] : []),
    ...matches.map((hit) => `- ${hit.reference}: ${quoted(hit.statement)}`),
    ...errorLines(v.warnings ?? []),
    ...(v.next ? [MORE] : []),
  ].join('\n');
}

const MORE = 'There is more. Read on with the cursor in next.';
const MORE_MEMORY = 'There is more. Read on with next as memory.cursor.';

function nodesText(v: NodesOut, context: TextContext): string {
  if (v.call_result === 'error') return errorText(v);
  if (v.skill_file) return v.skill_file.text;
  if (v.observability) return observationText(v.observability);
  if (v.memory_document) return [`${quoted(v.memory_document.title)}. ${MEMORY_NOTE}`, v.memory_document.markdown, ...(v.memory_document.next ? [MORE_MEMORY] : [])].join('\n');
  if (v.memory_page) return [`${countOf(v.memory_page.items.length, 'memory document')}. ${MEMORY_NOTE}`, ...v.memory_page.items.map((document) => `- ${document.document}: ${quoted(document.title)}`), ...errorLines(v.warnings ?? []), ...(v.memory_page.next ? [MORE_MEMORY] : [])].join('\n');
  if (v.matches !== undefined) return searchText(v, v.matches, context);
  if (v.call_status) {
    const status = v.call_status;
    return [
      `${countOf(status.active_total, 'such call')} running, ${status.completed.length} finished.`,
      ...status.active.map((call) => `Running since ${toolLocalMinuteEnglish(call.started_at)}: trace ${call.trace}`),
      ...status.completed.map((call) => `Finished: trace ${call.trace}, ${toolLocalMinuteEnglish(call.at)}, ${call.call_result}${call.error_code === null ? '' : `, ${call.error_code}`}`),
      ...(status.missing === undefined ? [] : [sentence(status.missing)]),
      `Next: ${sentence(status.next_action)}`,
    ].join('\n');
  }
  if (v.content !== undefined) {
    const structure = v.content.structure, status = structure?.entry_status, state = isKnowledgeEntryStatus(status) ? ENTRY_STATE[status] : null;
    const withdrawn = Array.isArray(structure?.grounds_withdrawn) && structure.grounds_withdrawn.length > 0 || typeof structure?.grounds_withdrawn_hidden_count === 'number' && structure.grounds_withdrawn_hidden_count > 0;
    const grounds = withdrawn && status !== 'withdrawn' ? 'Its grounds were withdrawn, so what it concludes no longer holds. What follows is the stored text:' : null;
    return [state, grounds, contentText(v.content, context)].filter((part) => part !== null).join('\n');
  }
  const nodes = v.nodes ?? [], missed = errorLines(v.warnings ?? []), note = v.coverage?.note ? [sentence(v.coverage.note)] : [];
  if (nodes.length === 0) return [...note, ...missed].join('\n') || 'There is nothing there.';
  // The last page of a read that is not complete says what is left out.
  const pending = !!v.feeding_pending?.length || nodes.some(node => node.feeding_complete === false);
  const complete = v.coverage?.complete === true && !missed.length && !v.next && !context.cursor && !pending;
  const build = context.build ? ` for build ${context.build}` : '';
  const summary = complete ? [`The requested entries${build} were read in full.`]
    : pending || v.coverage?.complete === false ? [`The requested entries${build} were read only in part.`] : [];
  return [...summary, ...nodes.flatMap(nodeLines), ...supplementLines(v.supplements ?? []), ...(v.coverage?.complete === false && !v.next ? note : []), ...missed, ...(v.next ? [MORE] : [])].join('\n');
}

function insidePair(text: string, at: number): boolean {
  if (at <= 0 || at >= text.length) return false;
  const before = text.charCodeAt(at - 1);
  const after = text.charCodeAt(at);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

function contentText(c: Content, context: TextContext): string {
  if (c.text === undefined) {
    const why = c.read_tier === 'retain_only' ? 'The Hub only keeps this source and does not give its text. To get what it holds, read the original object again: that makes a new record.' : `Its text is not given: its read tier is ${c.read_tier}.`;
    return [...(c.note ? [sentence(c.note)] : []), why].join(' ');
  }
  if (c.reference.startsWith('rec:')) {
    let value: unknown;
    try { value = forModel(JSON.parse(c.text)); } catch { return c.text; }
    if (typeof value === 'string') return value;
    const items = context.items ?? [], original = (id: string) => items.find((item) => item.id === id);
    const result = StoredValidationResult.safeParse(value);
    if (result.success) return [...resultLines(result.data, items), ...result.data.cross_item.map(claimLine)].join('\n');
    // A fragment of a result does not say its partition: the reference that points at it does.
    const partition = DELIVERY_DISPOSITION.find((disposition) => c.reference.includes(`#/partitions/${disposition}`));
    const shape = z.union(DELIVERY_DISPOSITION.map((disposition) => StoredPartitionItem[disposition]));
    const placed = (row: z.infer<typeof shape>): string => itemLine({ partition: partition ?? ('code' in row ? 'rejected' : 'reason' in row ? 'pending' : 'accepted'), item: row }, original(row.item));
    const item = shape.safeParse(value);
    if (item.success) return placed(item.data);
    const rows = shape.array().safeParse(value);
    if (rows.success) return rows.data.length > 0 ? rows.data.map(placed).join('\n') : 'It has no items.';
    const originals = ItemProjection.array().safeParse(value);
    if (originals.success) return originals.data.map((row) => itemName(row, row.id, row.label)).join('\n');
    return 'The record is in content.text of the machine-readable answer.';
  }
  const lines = c.text.split('\n');
  const position = context.cursor ? cursorPosition(c.reference, context.cursor) : null;
  const valid = position !== null && lines[position.line] !== undefined && (position.offset === 0 || position.offset < lines[position.line].length) && !insidePair(lines[position.line], position.offset);
  const start = valid ? position : { line: 0, offset: 0 };
  return `${context.cursor && !valid ? 'The cursor is no position in this text. It is shown from the start. ' : ''}The original text, ${countOf(c.text.length, 'character')}${valid ? `, from line ${start.line + 1} on` : ''}:\n${[lines[start.line].slice(start.offset), ...lines.slice(start.line + 1)].join('\n')}`;
}

// ---------------------------------------------------------------- resolve_reference

function resolveText(v: ResolveOut): string {
  if (v.call_result === 'error' || v.resolution === undefined) return errorText(v);
  const check = v.command_check;
  if (v.resolution === 'unresolved' && check?.evidence_status === 'not_in_manual') return `The command tree${check.version ? ` of version ${check.version}` : ''} has no command ${quoted(check.command)}.`;
  const head = v.resolution === 'resolved' ? 'Resolved.' : v.resolution === 'ambiguous' ? `Ambiguous: it fits ${countOf(v.references.length, 'place')}. Give a longer passage.` : 'Not resolved.';
  return [head, ...v.references.map((reference) => `- ${reference.reference}: ${quoted(reference.text)}`), ...new Set(v.diagnostics.map(sentence))].join('\n');
}

// ---------------------------------------------------------------- submit_result

/** The next step of a note that its text does not name yet: that of its missing facts, else its own. */
function noteNext(note: DispatchNote, shown: string): string {
  const steps = [...new Set(note.missing_facts?.length ? note.missing_facts.map((row) => row.next_action) : note.next_action ? [note.next_action] : [])].filter((step) => !shown.includes(step.trim()));
  return steps.length === 0 ? '' : ` Next: ${sentences(steps)}`;
}

/** One note on the run on the devices. Which sentence it gets is decided by its fields, never by the words of its text. */
export function dispatchNoteLine(note: DispatchNote): string {
  if (note.ended === null) return sentence(note.text);
  if (note.submission_verified === true && note.outcome === 'not_dispatched' && note.frozen !== true && note.booking?.coverage_complete === false) {
    const count = note.booking.declared_device_count;
    const devices = typeof count === 'number' && Number.isInteger(count) && count >= 0 ? ` (${countOf(count, 'device')})` : '';
    return `The check passed. Nothing ran on the devices: the run has no booking of the environment ${quoted(note.booking.target)}${devices}.${noteNext(note, '')}`;
  }
  const notRun = note.outcome === 'not_dispatched' || note.outcome === 'target_rejected' || note.outcome === 'proven_not_executed';
  if (note.result !== undefined && !notRun) return `The run on the devices is over. Its results: ${note.result}`;
  if (note.ended === 'unknown' || note.frozen === true || note.outcome === 'unknown') return `It is not known whether the run on the devices took place. ${sentence(note.text)}${noteNext(note, note.text)}`;
  if (notRun) {
    const facts = note.missing_facts?.length ? sentences(note.missing_facts.map((row) => row.fact)) : sentence(note.text);
    return `Nothing ran on the devices (${words(note.outcome!)}). ${facts}${noteNext(note, facts)}`;
  }
  return `${sentence(note.text)}${noteNext(note, note.text)}`;
}

function submitLead(v: SubmitOut): string {
  const step = v.step_name?.trim() ? `Step ${quoted(v.step_name.trim())}: ` : '';
  const lead = v.acceptance === 'accepted' ? `checked. ${v.counts === undefined ? '' : countsSentence(v.counts)}`.trimEnd()
    // A check the Hub could not finish found nothing wrong: nobody has judged the submission.
    : v.errors.length > 0 && v.errors.every((error) => error.code === 'check_error') ? 'the check did not finish. Nothing is judged.'
    : 'not accepted.';
  return step === '' ? `${lead[0]!.toUpperCase()}${lead.slice(1)}` : `${step}${lead}`;
}

function submitText(v: SubmitOut, context: TextContext): string {
  const notes: readonly DispatchNote[] = v.dispatch ?? [], items = context.items ?? [];
  const accepted = v.acceptance === 'accepted' ? v.result : undefined;
  const lines = [submitLead(v)];
  if (accepted !== undefined) lines.push(...resultLines(accepted, items, notes.some((note) => note.ended === null)), ...accepted.cross_item.map(claimLine));
  if (v.result?.contributions) {
    const { stored, not_stored: refused } = v.result.contributions;
    lines.push(`${countOf(stored.length, 'contribution')} stored, ${refused.length} not stored.`, ...refused.map((row) => `${itemName(items.find((item) => item.id === row.item), row.item, '')}: not stored. ${sentence(row.reason)}`));
  }
  lines.push(...sayOnce(notes.map(dispatchNoteLine)), ...submissionErrors(v.errors, items, new Set(accepted === undefined ? [] : itemsOf(accepted.partitions).map(({ item }) => item.item))));
  return lines.join('\n');
}

// ---------------------------------------------------------------- entry point

const RENDERERS: Record<string, (value: never, context: TextContext) => string> = {
  list_task_packs: listText,
  upload_file: uploadText,
  start_run: startText,
  get_nodes: nodesText,
  resolve_reference: resolveText,
  submit_result: submitText,
};

/** The line above the answer as JSON. The tools of the packs find the JSON of a kept answer by it (ANSWER_HEADINGS). */
const ANSWER_HEADING = 'Machine-readable answer';
/** A text of this many characters is long. */
const LONG_TEXT = 80;
/** A path, a reference or a link: the next call needs it as it is, however long it is. */
const ADDRESS = /^(?:\/|[a-z][a-z0-9+.-]*:)\S*$/i;

/** A value without the long texts that `shown` has word for word. `left` gets the place of each, a place in a list as *. */
function withoutShown(value: unknown, shown: string, at: string, left: Set<string>): unknown {
  if (Array.isArray(value)) return value.map((row) => withoutShown(row, shown, `${at}/*`, left));
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).flatMap(([key, field]) => {
    const place = `${at}/${key}`;
    if (typeof field !== 'string' || field.length < LONG_TEXT || ADDRESS.test(field) || !shown.includes(field)) return [[key, withoutShown(field, shown, place, left)]];
    left.add(place);
    return [];
  }));
}

/**
 * The answer as JSON, for what the text above it does not say: the ids and references that the next call takes, the fields, the counts. A
 * client that gives its model the text blocks gives it both, so a long text that `shown`, the first block, has word for word is not
 * written again here: `texts_above` names the fields it was left out of. The whole answer is in structuredContent.
 */
export function modelReferencesText(value: Record<string, unknown>, context: TextContext = {}, shown = '', minimal = false): string {
  const left = new Set<string>(), rest = recordsOf(shown === '' ? value : withoutShown(value, shown, '', left));
  // Older program clients locate the saved JSON by the final marker. Keep model responses unchanged.
  return ANSWER_HEADING + (minimal ? '\n供模型引用\n' : '\n') + JSON.stringify({
    ...rest,
    original_cases: context.items?.map(item => ({ id: item.id, autoid: item.fields.autoid ?? item.fields.case_id ?? null, title: item.fields.title ?? null })),
    texts_above: left.size === 0 ? undefined : [...left],
  });
}

/** The text of an answer. `value` and `context` are what forModel returned. */
export function toolText(tool: string, value: unknown, context: TextContext = {}): string {
  const render = RENDERERS[tool] as ((value: unknown, context: TextContext) => string) | undefined;
  if (render === undefined) throw new Error(`no text renderer for ${tool}`);
  return render(value, context);
}

/** Stands in for a text that could not be laid out: the answer itself is never lost to it. */
export const FALLBACK_TEXT = 'The call has an answer, but this text of it could not be written. Read the machine-readable answer.';
