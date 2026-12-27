// The task of the writer of one plan. It begins with what the case has to show and gives what no look-up and no check can give: the last run, what has to be in place first,
// the commands this case uses and the hosts it may use. A task of 3.39.0 had 95,000 to 115,000 characters with 45 demands, the sentence that matters in the middle of them, and
// a writer used about a third of its longest section. What check-plan.ts finds is not told here, and what a look-up prints is named with the line that prints it.
import { dirname, join } from 'node:path';
import { conditionKind, hostsAway, isSegmentScoped, managedCallLines, scopesByAction, renderPriorDeviceHistoryLines, responderServiceLines, captureLines, serviceLines, type BriefKnowledge, type BriefNode, type CarriedOver, type CompileBriefV1 } from './authoring-brief.ts';
import { branchConditionLines, type saidOfLines } from './branch-notes.ts';
import { HOST_READS_DIRECTORY, READS_DIRECTORY } from './device-read-lines.ts';
import { hostFactLines, type HostReads } from './host-facts.ts';
import { executorFactLines } from './executor-rules.ts';
import { analysisLines, earlierRoundLines, lastRoundLines, refusedWords, type PassedRun, type RefusedPass } from './last-round.ts';
import { addressKey, addressRanges } from './manifest.ts';
import { elsewhereLines } from './manual-elsewhere.ts';
import { readAgainRule } from './repeat-read.ts';
import { implicitAccessRefused } from './plan-commands.ts';
import { shortReference } from './plan-defaults.ts';
import { planText } from './plan-files.ts';
import { PLAN_FAULT_DIRECTORY } from './plan-fault.ts';
import type { RunChecks } from './plan-ir.ts';
import type { AllowedCall } from './profile.ts';
import type { PriorAttributionItem, PriorRoundRecord } from './rework-history.ts';
import { destructiveHit, destructiveNames, type DestructiveCommands } from './runtime-contract.ts';
import { scriptGuideLines } from './script-method.ts';
import { commandWords, documentLines, examples, manualParts, specificationLine, underHeading, type Specification } from './specification.ts';
import { quotedPath } from './subagent-roles.ts';
import { wrapProseLine } from './text.ts';
import { ALLOWED_PROGRAMS } from './readonly-linux.ts';

const PASSAGE_CHARS = 1_400, PASSAGES = 2, STATEMENT_CHARS = 420, STATEMENTS = 12, SIGNATURE_CHARS = 420;
const clip = (text: string, chars: number): string => (text.length > chars ? `${text.slice(0, chars)}...` : text);
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const quoted = (text: string): string => JSON.stringify(text);
const list = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/**
 * What the output file holds when the writer starts. `was`: what became of that plan, where it is known: it `passed` in the last run of the case, it `ran` there and did not pass, it ran and that came to
 * no conclusion (`silent`), or it is `new` and no device has run it. `settled`: it ran and does not run again as it is, whatever its analysis says.
 */
export interface HeldPlan { form: 'draft' | 'sent'; beside: string[]; was?: 'passed' | 'ran' | 'settled' | 'silent' | 'new' }
/** The command of a tool, ready to be run. */
export interface ToolLines { check: string; command: string; contract: string; host?: string; device?: string }

type Atom = Pick<CompileBriefV1['materials']['original_case']['atoms'][number], 'atom_id' | 'kind' | 'text'>;
export interface WriterTaskInput {
  autoid: string; item: string; path: readonly string[]; atoms: readonly Atom[]; round: number; out: string;
  /** What the author wrote for the branches the case is in (branchNoteLines). */
  branchNotes?: readonly string[];
  held: HeldPlan | null; note?: string; rulings: readonly string[];
  brief: CompileBriefV1 | null; knowledge: BriefKnowledge | null; carried: readonly CarriedOver[];
  /** How the record of the recomposition says the expected result is seen (seenBy), and what it says of the lines of the notes for the branches. */
  seen?: string | null; branch?: ReturnType<typeof saidOfLines>;
  /** The runs of the case, oldest first, the log of each, and the sessions of the last one as they were returned. */
  rounds: readonly PriorRoundRecord[]; logs: ReadonlyArray<string | null>; sessions: Readonly<Record<string, string>>; unrecorded: PriorAttributionItem | null;
  /** The section on the last run of the case where it passed (runsOfCase): then every round of `rounds` is an earlier one. `passes`: the runs that passed; `refusedPass`: the one of them whose plan an audit sent back. */
  passed?: readonly string[]; passes?: readonly PassedRun[]; refusedPass?: RefusedPass;
  specifications: readonly Specification[]; reads: HostReads;
  /** The folder with the sections of the manual, or its one file (manual-folder.ts), from the work folder on. */
  manual?: string | null;
  /** What the rules of the executor say that it does by itself (RuntimeContract.facts). */
  executorFacts?: readonly string[];
  /** Whether the product runs a command in the global session alone. */
  globalOnly?: (path: string) => boolean;
  /** The commands that its contract declares as never sent (RuntimeContract.destructive). */
  destructive?: DestructiveCommands;
  calls: readonly AllowedCall[]; checks: RunChecks | null; references: readonly string[]; tools: ToolLines; workDir: string; scope: string;
  /** Command lines beside those of the recomposition whose signature the writer may need: those of the last plan, and those an analysis asked to be looked at. */
  lines: readonly string[];
}


/** The actions of the case by the scope they run in, where it has both and the executor has methods for a partition. */
const scopesOf = (input: WriterTaskInput): ReturnType<typeof scopesByAction> => (input.calls.some((call) => call.method.startsWith('cmd_seg_')) ? scopesByAction(input.brief?.materials.original_case.execution) : null);

function goal(input: WriterTaskInput): string[] {
  const scopes = scopesOf(input), both = scopes?.global.filter((id) => scopes.partition.includes(id)) ?? [];
  const says = (atom: Atom): string => (atom.kind === 'expectation' ? 'expected result' : 'step');
  return [`# The plan of test case ${input.autoid}${input.round > 1 ? `, round ${input.round}` : ''}`, '', '## What this case has to show',
    ...(input.path.length ? [`Path: ${input.path.join(' > ')}`] : []),
    ...(input.branchNotes ?? []),
    ...input.atoms.map((atom) => `- ${atom.atom_id}, ${says(atom)}: ${atom.text}`),
    'The plan does these steps on the test environment.',
    ...input.rulings.map((ruling) => `- Decided by the user: ${oneLine(ruling)}`),
    ...(isSegmentScoped(input.brief?.materials.original_case.execution) && input.calls.some((call) => call.method.startsWith('cmd_seg_'))
      ? ['- The author works inside a partition. The executor makes it on one device, before the first line that cmd_seg_config or cmd_seg_enable sends there, and removes it at the end.'] : []),
    ...(scopes ? [`- The author works in the global session in ${list(scopes.global)}, and inside a partition in ${list(scopes.partition)}${both.length ? `: ${list(both)} ${both.length > 1 ? 'have' : 'has'} a part in each` : ''}. The executor makes the partition on one device, before the first line that cmd_seg_config or cmd_seg_enable sends there, and removes it at the end.`,
      '- Where lines sent to a device name an action in author_step_refs, one of them is sent in the session of that action. For an action inside the partition a line that only reads, or that runs in the global session only, is taken as well.'] : []),
    ...foreignAddresses(input),
    '', `Write the plan to ${input.out} (item ${input.item}).${heldWords(input)}`,
    ...(input.note ? ['', '## Why it comes to you', input.note] : [])];
}
/** Addresses in the author's words that this environment does not have. Where one of its own took their place without a word, the audit saw a value of the author changed. */
function foreignAddresses(input: WriterTaskInput): string[] {
  const here = new Set((input.brief?.materials.bed_facts.segments ?? []).flatMap((segment) => [...segment.members.map((member) => member.address), ...(segment.case_addresses ?? [])]).map(addressKey));
  const written = input.atoms.flatMap((atom) => (atom.text.match(/[0-9a-f:.]{3,}/gi) ?? []).map((run) => run.replace(/^\.+|[.]+$|(?<!:):$/g, '')));
  const foreign = [...new Set(written)].filter((run) => { const key = addressKey(run); return key !== null && !here.has(key); });
  return foreign.length ? [`- ${list(foreign)} ${foreign.length > 1 ? 'are not addresses' : 'is not an address'} of this environment. Where one of this environment takes the place of an address of the author, its binding names that one in author_case_literal. An address that is itself what the case tests stays as it is.`] : [];
}
function heldWords(input: WriterTaskInput): string {
  const { held, rounds } = input;
  if (held === null) return '';
  const beside = held.beside.length ? ` The file${held.beside.length > 1 ? 's' : ''} it names, ${list(held.beside)}, stand${held.beside.length > 1 ? '' : 's'} beside it.` : '';
  const plan = held.was === 'passed' ? 'the plan that passed in the last run' : held.was === 'new' ? 'a plan that no device has run yet' : held.was === 'silent' ? 'a plan whose last run came to no conclusion' : rounds.length && !passedLast(input) ? `the plan of round ${rounds.at(-1)!.round}` : 'the plan';
  return held.form === 'draft' ? ` It holds ${plan}, as its writer left it, for you to change.${beside}`
    : ` It holds ${plan}, in the form it was sent in (slots.plan), because its draft was not kept. check-plan.ts takes this form too; its fields are in tools/plan-fields.md of the skill, and \`unsettled\` stands at its top, beside item.`;
}

/** Whether the case passed in its last run: the rounds in its history, which failed, all came before. */
const passedLast = ({ held, passed }: WriterTaskInput): boolean => held?.was === 'passed' || Boolean(passed?.length);
/** A plan that fails now and then can pass in its last run and be at fault all the same: what was found in it stands with its last failed run (functions/plan-fault.ts), and is told whole with the last run. */
const faultOf = (input: WriterTaskInput): PriorAttributionItem | undefined => { const found = passedLast(input) ? input.rounds.at(-1)?.attribution : undefined; return found?.sourceFile.split('/').includes(PLAN_FAULT_DIRECTORY) ? found : undefined; };
function lastRun(input: WriterTaskInput): string[] {
  if (passedLast(input)) {
    // Where the file still holds the plan of that run, what an audit found in it is why the case comes to this writer, and stands above.
    const [heading, ...rows] = input.passed ?? [], runs = (input.passes ?? []).filter((one) => one.after >= input.rounds.length), audit = refusedWords(input.held?.was === 'passed' ? runs.slice(0, -1) : runs, input.refusedPass);
    const found = faultOf(input), fault = found ? ['What was said of this plan. Nobody has confirmed it:', ...analysisLines(found)] : [];
    return heading === undefined ? fault : [heading, ...(audit === null ? [] : [audit]), ...rows, ...fault];
  }
  const last = input.rounds.at(-1), loose = input.unrecorded, label = last?.attribution?.label, silent = input.held?.was === 'silent', another = silent || input.held?.was === 'new';
  const other = loose === null || last?.attribution?.sourceFile === loose.sourceFile ? [] : [`An analysis that names no round says, unconfirmed as well: ${[loose.judged, loose.cause, loose.remedy].filter((text) => text).map((text) => oneLine(text!)).join(' / ')}`];
  if (!last) return other.length ? ['## An analysis of an earlier run', ...other] : [];
  return [...lastRoundLines({ record: last, log: input.logs[input.rounds.length - 1] ?? null, sessions: input.sessions, another, silent, asSent: input.held?.form === 'sent' }), ...other,
    // Both sentences are about the plan that ran.
    ...(another ? [] : input.held?.was !== 'settled' && (label === 'target_side' || label === 'transient') ? [`It puts the cause ${label === 'transient' ? 'on something that passes' : 'on the device'}: the plan is run again as it is when you leave it unchanged.`] : last.attribution ? ['A plan that is left unchanged is not run again.'] : [])];
}

/** The conditions of a record by whose words they are: the plan sets the first up, the check of the record compared the second with their source, and nothing compared the third. */
const CONDITIONS = [['to_set_up', 'It judges that the steps need this and that the test case does not say so. The plan sets it up:'], ['quoted', 'From the sources, word for word:'], ['settled', 'What it takes as settled, in its own words:'], ['open', 'Not settled:']] as const;
/** What the recomposition says has to be in place, how it carries the author's words over, and what it left open. The prose is a model's; the manual's words stand under their references. */
function conditions(input: WriterTaskInput): string[] {
  const brief = input.brief, original = brief?.materials.original_case, rows = brief?.materials.prerequisites.from_recompose_states ?? [];
  if (!brief || !original) return [];
  const manual = cited(input);
  const kindOf = (one: (typeof rows)[number]): (typeof CONDITIONS)[number][0] => (conditionKind(one) === 'settled' && one.quote !== undefined ? 'quoted' : conditionKind(one));
  /** A quote with the places it can stand in, and the recomposer's own words, each named where the other stands before it. A row without words of its own has the quote in their place. */
  const words = (one: (typeof rows)[number]): string[] => {
    const own = one.quote !== undefined && one.reason === `“${one.quote}”` ? '' : oneLine(one.reason), quote = one.quote === undefined ? '' : `“${oneLine(one.quote)}” (${one.prerequisites.map((reference) => shortReference(reference)).join(', ')})`;
    return (kindOf(one) === 'quoted' ? [quote, own && `Its reading: ${own}`] : [own, quote]).filter(Boolean);
  };
  const row = (one: (typeof rows)[number]): string[] => [...words(one).map((line, n) => (n ? `  ${line}` : `- ${one.atom ? `[${one.atom}] ` : ''}${line}`)), ...one.prerequisites.filter((line) => !/^(?:tree|src|rec):/.test(line)).map((line) => `  ${oneLine(line)}`), ...(one.part?.missing_fact ? [`  Not known: ${oneLine(one.part.missing_fact)}${one.part.next_action ? `. Next: ${oneLine(one.part.next_action)}` : ''}`] : []), ...(one.part?.conflicts?.length ? [`  In conflict: ${one.part.conflicts.map(oneLine).join('; ')}`] : [])];
  const out = [
    ...(input.seen ? [`How the expected result is seen, by its reading: ${oneLine(input.seen)}`] : []),
    ...(input.carried.length ? ['How the words of the author are carried over:', ...input.carried.map((part) => `- [${part.atom}] ${oneLine(part.adapted_text ?? part.action).replace(/[。.]$/, '')}${part.commands.length ? `. Commands: ${part.commands.map((line) => `\`${line}\``).join(', ')}` : ''}${part.conditions.length ? `. It holds where: ${part.conditions.map(oneLine).join('; ')}` : ''}`)] : []),
    ...branchConditionLines(input.branch ?? [], shortReference),
    ...CONDITIONS.flatMap(([kind, heading]) => { const own = rows.filter((one) => kindOf(one) === kind); return own.length ? [heading, ...own.flatMap(row)] : []; }),
    ...(original.recomposition.unresolved_unknowns.length ? ['Left open:', ...original.recomposition.unresolved_unknowns.map((text) => `- ${shortReference(oneLine(text))}`)] : []),
    ...(brief.materials.prerequisites.from_product_catalog.length ? ['The product catalogue asks for:', ...brief.materials.prerequisites.from_product_catalog.map((text) => `- ${oneLine(text)}`)] : []),
  ];
  if (manual.length) out.push('What the manual says at the places that these sentences rest on. A locator names such a place by the reference before the words:', ...manual.map((entry) => `- ${shortReference(entry.reference)}\n  ${clip(entry.statement.trim(), STATEMENT_CHARS).replace(/\n/g, '\n  ')}`));
  return out.length ? ['## What the recomposition of the case found', 'Another model wrote these sentences from the author\'s text, the manual and the specification; nobody has confirmed them.', ...out] : [];
}
/** The entries of the manual that the recomposition cites, in the order in which its sentences stand in the task. */
function cited({ brief, knowledge, carried, branch = [] }: WriterTaskInput): BriefNode['entries'][number][] {
  const references = [...carried.flatMap((part) => [...part.equivalence_refs, ...(part.command_refs ?? [])]), ...branch.flatMap(({ rows }) => rows.flatMap((row) => row.source_refs ?? [])), ...(brief?.materials.prerequisites.from_recompose_states ?? []).flatMap((row) => row.prerequisites)];
  return [...new Set(references)].flatMap((reference) => entryOf(knowledge, reference) ?? []).slice(0, STATEMENTS);
}
/** An entry of the manual by its reference. The entries of commands stand in the list of commands. */
function entryOf(knowledge: BriefKnowledge | null, reference: string): BriefNode['entries'][number] | null {
  const hit = /^tree:[0-9a-f]{64}(\/[^@]*)@([0-9a-f]{64})$/.exec(reference);
  if (!knowledge || !hit || hit[1]!.startsWith('/commands')) return null;
  for (const node of knowledge.nodes.values()) { const entry = node.entries.find((one) => one.reference === reference); if (entry) return entry; }
  return null;
}

/** Where the specifications and the manual are, and how a plan quotes a specification. */
function documents({ specifications, manual = null, knowledge }: WriterTaskInput): string[] {
  // Told the reference alone, five of eight writers named a specification of some 900 lines as a whole for the sentence that they meant.
  const cited = ({ reference, quotable }: Specification): string => (quotable ? `. A locator quotes its lines: {"reference": "${shortReference(reference)}", "line_range": [<first>, <last>]}` : `, cited as ${shortReference(reference)}. A plan of this run cannot quote it`);
  return documentLines(specifications.map((one) => specificationLine(one, cited(one))), manual, { text: specifications.some((one) => one.text !== null), parts: knowledge ? manualParts(knowledge) : [] });
}
/** What the specifications say of the commands the recomposition names: neither the command tree nor the manual tells what the columns of an output mean. */
const specificationPart = ({ specifications, knowledge }: WriterTaskInput, commands: readonly string[]): string[] => (knowledge ? underHeading(commandWords(specifications, commands, knowledge, PASSAGES, PASSAGE_CHARS)) : []);

const LEVEL = /CLI_LEVEL_[A-Z]+/;
const RANGE = /(?<![\d.])(\d[\d,]*)\s*(?:to|and|-|–|~|～|至|到)\s*(\d[\d,]*)(?![\d.])/g, NUMBER = /(?<![\w.,/])\d[\d,]*(?![\w.])/g;
/**
 * The signature of an entry with the numbers that the entry states for a parameter. The signature has those of the type: in one tree 390 of 1,261 whole numbers take fewer, such as 16384
 * to 131072 where the type has 0 to 4294967295, and no check holds a value to them. A description that names another number beside its one range leaves the signature as it is.
 */
export function statedSignature(statement: string): string {
  const [signature = '', ...rest] = statement.split('\n'), says = new Map(rest.flatMap((line) => { const hit = /^\s*(\w+): (.*)$/.exec(line); return hit ? [[hit[1]!, hit[2]!] as const] : []; }));
  const number = (text: string): number => Number(text.replaceAll(',', ''));
  return signature.replace(/<(\w+):int (\d+)\.\.(\d+)/g, (whole, name: string, least: string, most: string) => {
    const text = says.get(name) ?? '', ranges = new Map([...text.matchAll(RANGE)].map((hit) => [number(hit[1]!), number(hit[2]!)] as const).filter(([from, to]) => from < to).map(([from, to]) => [`${from}..${to}`, [from, to] as const]));
    const [range] = [...ranges.values()], other = (text.replace(RANGE, ' ').match(NUMBER) ?? []).map(number);
    return ranges.size !== 1 || !range || range[0] < Number(least) || range[1] > Number(most) || other.some((one) => one < range[0] || one > range[1]) ? whole : `<${name}:int ${range[0]}..${range[1]}`;
  });
}
/** The commands of the case, one line each: the signature of the command tree, the one of the manual where it names the parameters, and the level. */
function commandLines(input: WriterTaskInput, commandOf: (line: string) => string | null): string[] {
  const knowledge = input.knowledge, cites = input.brief?.materials.commands_and_manual, named = [...cites?.named_commands.map((one) => one.path) ?? [], ...cites?.global_only_paths ?? []], inside = isSegmentScoped(input.brief?.materials.original_case.execution);
  if (!knowledge) return [];
  const paths = [...new Set([...named, ...[...cited(input).flatMap((entry) => examples(entry.statement)), ...input.lines].flatMap((line) => commandOf(line) ?? [])])], levels = new Map<string, string[]>(), scopes = scopesOf(input);
  for (const path of paths) {
    const node = knowledge.nodes.get(path), tree = node?.entries.find((entry) => LEVEL.test(entry.statement));
    if (!node || destructiveHit(input, path)) continue;
    const first = (tree ?? node.entries[0])?.statement.split('\n', 1)[0] ?? '', signature = tree ? statedSignature(tree.statement) : first, manual = node.entries.find((entry) => entry !== tree && !entry.statement.includes('\n') && entry.statement.trim() !== first)?.statement.trim();
    const level = LEVEL.exec(tree?.statement ?? '')?.[0] ?? 'no level given', line = clip(`${signature}${manual && /[<[{]/.test(manual) ? `   manual: ${manual}` : ''}`, SIGNATURE_CHARS);
    // A case with actions in both sessions has commands for each. Those that the product runs in the global session alone stood under a heading that offered the methods of the partition too.
    // For one that cannot be sent where the case is, the task said nothing at all until 3.52.0, and the recomposition beside it named the command.
    const globalOnly = input.globalOnly?.(path) === true, heading = `${level}${sentWith(input, level, (inside || scopes !== null) && globalOnly)}`;
    levels.set(heading, [...(levels.get(heading) ?? []), line]);
  }
  const missing = input.brief?.materials.commands_and_manual.missing_paths ?? [];
  if (!levels.size && !missing.length) return [];
  const elsewhere = elsewhereLines(knowledge, paths, (reference, text) => cited(input).some((entry) => entry.reference === reference && clip(entry.statement.trim(), STATEMENT_CHARS).includes(text)));
  return ['## Commands', 'Of the command tree, those nearest to this case. A look-up finds the others, and gives the meaning of the parameters and the manual\'s text.',
    ...[...levels].flatMap(([heading, lines]) => [`${heading}:`, ...lines.map((line) => `- ${line}`)]), ...(elsewhere.length ? ['What the manual says of them beneath other headings:', ...elsewhere] : []), ...(missing.length ? [`Named by the recomposition, but not in this tree: ${missing.map((path) => decodeURIComponent(path)).join(', ')}`] : [])];
}

/** The method that sends a command of this level: of those the check takes for it, the one that takes the fewest others. */
function sentWith(input: WriterTaskInput, level: string, globalOnly = false): string {
  const inside = isSegmentScoped(input.brief?.materials.original_case.execution);
  const refuses = (method: string): number => ['CLI_LEVEL_CONFIG', 'CLI_LEVEL_ENGINEER'].filter((one) => implicitAccessRefused(one, method)).length;
  const fitting = (partition: boolean): string | undefined => [...new Set(input.calls.filter((call) => has('device_cli')(call) && call.method.startsWith('cmd_seg_') === partition).map((call) => call.method))].filter((method) => !implicitAccessRefused(level, method)).sort((a, b) => refuses(b) - refuses(a))[0];
  // In a case inside a partition the check takes a method of the whole device for a line that runs in the global session only.
  const out = inside && globalOnly, fit = fitting(inside && !out), there = scopesOf(input) && !globalOnly ? fitting(true) : undefined;
  if (out && fit !== undefined) return `, sent with ${fit} outside the partition, in the global session only`;
  if (globalOnly) return fit === undefined ? ', in the global session only' : `, sent with ${fit}, in the global session only`;
  return fit === undefined ? there === undefined ? '' : `, sent inside the partition with ${there}` : `, sent with ${fit}${there === undefined ? '' : `, and inside the partition with ${there}`}`;
}

function environment(input: WriterTaskInput): string[] {
  const facts = input.brief?.materials.bed_facts;
  if (!facts) return [];
  if (facts.facts_status === 'manifest_unavailable') return ['## The test environment', 'Its inventory is not in this run, so its addresses are not known.'];
  const of = (members: (typeof facts.segments)[number]['members']): string => { const byDevice = new Map<string, string[]>(); for (const one of members) byDevice.set(one.device, [...(byDevice.get(one.device) ?? []), one.address]); return [...byDevice].map(([device, addresses]) => `${device} ${addresses.join(', ')}`).join('; '); };
  const tested = facts.segments.filter((segment) => segment.members.some((one) => one.type === 'load-balancer')), rest = facts.segments.filter((segment) => !tested.includes(segment)), away = hostsAway(facts);
  const own = facts.segments.flatMap((segment) => (segment.case_addresses ? [`- ${segment.subnet}: ${addressRanges(segment.case_addresses).join(', ')}`] : []));
  const services = facts.backends.filter((one) => one.service !== null), byAddress = new Map<string, string[]>();
  for (const one of services) byAddress.set(`${one.device} ${one.address}`, [...(byAddress.get(`${one.device} ${one.address}`) ?? []), one.service!]);
  return [`## The test environment${facts.bed_name ? ` ${facts.bed_name}` : ''}`,
    ...(tested.length ? ['Subnets of the devices under test. A host on one of them and the device reach each other directly:', ...tested.map((segment) => `- ${segment.subnet}: ${of(segment.members)}`)] : []),
    ...(rest.length ? ['Other subnets:', ...rest.map((segment) => `- ${segment.subnet}: ${of(segment.members)}`)] : []),
    ...(own.length ? ['Addresses that no machine has and that this run may use for virtual services and floating addresses:', ...own] : tested.length ? ['This run has no address of its own for virtual services and floating addresses.'] : []),
    ...(tested.length ? ['A parameter of a command that is an address takes only the addresses above, a network with its mask that one of them lies in, and an address that the author wrote.'] : []),
    ...(away.length ? [`On no subnet of the device: ${list([...new Set(away.map((one) => one.device))])}. The inventory states no route between them and the device, and the device cannot answer them without a route back.`] : []),
    ...(byAddress.size ? [`Services of the environment: ${[...byAddress].map(([at, ports]) => `${at}: ${ports.join(', ')}`).join('; ')}`] : []),
    ...(facts.blind.length ? [`No host shares a subnet with these addresses of a device: ${facts.blind.map((one) => `${one.device} ${one.address}`).join(', ')}`] : []),
    ...facts.unknowns.map((one) => `- ${one.device}: ${one.reason}`), ...serviceLines(facts.services), ...responderServiceLines(facts.responder_services),
    ...(facts.forbidden_combinations.length ? [`Not used together: ${facts.forbidden_combinations.join('; ')}`] : []),
    ...(facts.execution_failure_markers.length ? [`A line of output with one of these texts fails the case, unless a check of the plan looks for it: ${facts.execution_failure_markers.map(quoted).join(', ')}`] : []),
    ...((lines) => (lines.length ? ['The test hosts:', ...lines] : []))(hostFactLines(input.reads)), ...input.references.map((line) => `- ${line}`)];
}

/** What each op asks. An executor that finds the number before a text finds the one after it too. */
const ASKS: Readonly<Record<string, string>> = { not_found: 'not_found, that a piece of the expected result does not, or a parameter that the plan configured and removed before on the object that is read', found_times: 'found_times, that the text stands there exactly `count` times', number_before: 'number_before or number_after, that the number directly before or after the text, read whole, lies from `min` to `max`', equals: 'equals, that the text is the whole output' };
/** Which texts may be absent is another matter in blocks (block-expected.ts). Told as one rule, the narrower one, it cost eight writers and analysts of 3.42.1 51,000 characters of thinking. */
const ABSENT_IN_BLOCKS = 'with op not_found, that any text does not';
/**
 * What a check can ask in this run, and what can be done with a value of an output. A writer that had to count 20,000 rows looked for a way to do it through 13 calls before it read that a check counts.
 * Said is what the functions are and take, the same for every case, and not what to do with them.
 */
function checkLines(checks: RunChecks | null, calls: readonly AllowedCall[]): string[] {
  if (!checks) return [];
  const asks = (ops: readonly string[]): string[] => ops.flatMap((op) => (ASKS[op] ? [`with op ${ASKS[op]}`] : []));
  const again = readAgainRule(checks.again ?? [], (object, method) => calls.some((call) => call.object === object && call.method === method));
  const more = [...(checks.blocks.includes('not_found') ? [ABSENT_IN_BLOCKS] : []), ...asks(checks.blocks.filter((op) => op !== 'not_found' && !checks.steps.includes(op))), ...(checks.relations.length ? [`whether two kept outputs are ${checks.relations.map((relation) => (relation === 'same' ? 'the same' : 'different')).join(' or ')}`] : [])];
  return [`- a check, of the output of one step, and every one has to hold: ${['that a text stands in it', ...asks(checks.steps)].join('; ')}${more.length ? `. In blocks also: ${more.join('; ')}` : ''}`,
    ...(checks.cells ? ['- a value of an output, in blocks: CAPTURE keeps the output of a command, SELECT_CELL takes one cell without a blank in it out of that, and a later command can have it'] : []), ...(again === null ? [] : [`- ${again}.`])];
}

const has = (role: string) => (call: AllowedCall): boolean => Object.values(call.parameters).includes(role);
/**
 * The calls a step of this case can make, by what they send. The methods of a partition are there for a case in one. Of the others the check takes two there, for a line that only reads or that the product runs in the global session alone (legacyPartitionGaps): listed with those
 * of the partition they were taken for any line, and the check sent the plan back. What only the program writes is left out.
 */
function callLines(input: WriterTaskInput): string[] {
  const inside = isSegmentScoped(input.brief?.materials.original_case.execution), partition = (call: AllowedCall): boolean => call.method.startsWith('cmd_seg_'), split = inside && input.calls.some(partition), scopes = scopesOf(input);
  const line = has('device_cli'), outside = (call: AllowedCall): boolean => split && line(call) && !partition(call);
  const calls = input.calls.filter((call) => !has('literal_assertion')(call) && !has('cell_source')(call) && (inside || scopes !== null || !partition(call)) && (!outside(call) || ['cmd_config', 'cmd_enable'].includes(call.method)));
  if (!calls.length) return [];
  const kinds: Array<[string, (call: AllowedCall) => boolean]> = [
    ...(scopes ? [[`a line on the command line of a device, in the global session, for ${list(scopes.global)}, and for every action a line that only reads or that runs in the global session only`, (call) => line(call) && !partition(call)], [`a line on the command line of a device, inside the partition, for ${list(scopes.partition)}`, (call) => line(call) && partition(call)]] as Array<[string, (call: AllowedCall) => boolean]>
      : [['a line on the command line of a device', (call) => line(call) && !outside(call)], ['a line that only reads or that runs in the global session only, outside the partition', outside]] as Array<[string, (call: AllowedCall) => boolean]>),
    ['a line that only reads, in the Linux shell of a device', has('device_readonly_shell')],
    ['a line in the shell of a test host', has('host_shell')], ['a wait of so many seconds', has('wait')], ['a Python script on a test host', has('script_name')]];
  const rest = calls.filter((call) => !kinds.some(([, is]) => is(call)));
  // Objects that take the same methods stand together, and so do the hosts behind one object.
  const named = (rows: readonly AllowedCall[]): string => { const by = new Map<string, string[]>(); for (const call of rows) by.set(call.object, [...(by.get(call.object) ?? []), call.method]); const sets = new Map<string, string[]>(); for (const [object, methods] of by) sets.set(methods.join(', '), [...(sets.get(methods.join(', ')) ?? []), object]); return [...sets].map(([methods, objects]) => `${list(objects)}: ${methods}`).join('; '); };
  const told = (some: typeof kinds): string[] => some.flatMap(([what, is]) => { const rows = calls.filter(is); return rows.length ? [`- ${what}: ${named(rows)}`] : []; }), onDevice = told(kinds.slice(0, 2));
  // A writer learned of these from the refusal alone, in the last part of the check: of three whose case shuts a device down two ended with a plan that restarts it (2026-12-26).
  const never = onDevice.length && input.destructive ? [`- never sent to a device: ${destructiveNames(input.destructive)}`] : [];
  const facts = input.brief?.materials.bed_facts, managed = input.brief?.materials.original_case.execution?.calls ?? [];
  // The role and the list of fields speak of scripts that a step runs by name. That this executor has no call for that was said nowhere (16,700 characters of thinking of eight writers and analysts of 3.42.1).
  const noScripts = calls.some(has('host_shell')) && !calls.some(has('script_name')) ? ['- a Python script: no call of this executor runs one by its name, so `scripts` has no use here. `file` on a step puts a program on a test host, and a line in its shell runs it'] : [];
  return ['## The calls of a step (object: methods)', ...onDevice, ...never, ...told(kinds.slice(2)), ...noScripts, ...(rest.length ? [`- others: ${named(rest)}`] : []), ...checkLines(input.checks, calls), ...(managed.length ? ['Calls with an execution context that fit this case:', ...managedCallLines(managed)] : []), ...captureLines(facts?.capture_objects), ...scriptGuideLines(facts?.scripts)];
}

type Segments = CompileBriefV1['materials']['bed_facts']['segments'];
/** A draft as it looks when it is ready, for a writer that has none in its output file. The form is the point; the values in <> are the writer's. The program finds the addresses of the bindings. */
export function exampleDraft(input: Pick<WriterTaskInput, 'item' | 'calls'> & { atoms: readonly Pick<Atom, 'atom_id' | 'kind'>[]; segments?: Segments; inside?: boolean }): string {
  const device = input.calls.find((call) => has('device_cli')(call) && call.method === (input.inside ? 'cmd_seg_config' : 'cmd_config')) ?? input.calls.find(has('device_cli')), shells = input.calls.filter(has('host_shell'));
  // A subnet with a device under test and a host that takes a command by its own name.
  const tested = (one: Segments[number]['members'][number]): boolean => one.type === 'load-balancer', shell = (one: Segments[number]['members'][number]): AllowedCall | undefined => shells.find((call) => call.object === one.device);
  const segment = input.segments?.find((one) => one.members.some(tested) && one.members.some(shell)), near = segment?.members.find(shell), host = near ? shell(near) : shells[0], family = segment?.family ?? 'ipv4';
  const bindings = segment ? { device: { role: 'dut_interface', family, device: segment.members.find(tested)!.device, subnet: segment.subnet }, host: { role: 'client_host', family, device: near!.device, same_subnet_as: 'device' } } : { device: { role: 'custom', family, literal: '<address>' } };
  const actions = input.atoms.filter((atom) => atom.kind !== 'expectation'), results = input.atoms.filter((atom) => atom.kind === 'expectation');
  const step = (call: AllowedCall | undefined, line: string, more: Record<string, unknown>): Record<string, unknown> => ({ object: call?.object ?? '<object>', method: call?.method ?? '<method>', args: [line], keywords: {}, description: '<one Chinese sentence>', ...more });
  return planText({ schema: 'plan-ir@1', item: input.item, handling: 'handled', text: '<one Chinese sentence>', address_bindings: bindings,
    steps: [step(device, '<command with ${addr:device}>', { precondition_locator: { reference: '<tree: reference of the manual>' } }), step(device, '<command>', { author_step_refs: [actions[0]?.atom_id ?? 'a1'] }), step(host, '<command>', { keywords: { timeout: 20 } })],
    expects: [{ after: 3, text: '<words of that output>', rationale: '<one Chinese sentence>', ...(results.length > 1 ? { locator: { atom_id: results[0]!.atom_id } } : {}) }] }).trimEnd();
}
function example(input: WriterTaskInput): string[] {
  if (input.held !== null || !input.brief) return [];
  return ['## What a plan looks like', '```json', exampleDraft({ item: input.item, calls: input.calls, atoms: input.atoms, segments: input.brief.materials.bed_facts.segments, inside: isSegmentScoped(input.brief.materials.original_case.execution) || scopesOf(input)?.partition.includes(input.atoms.find((atom) => atom.kind !== 'expectation')?.atom_id ?? '') === true }), '```'];
}

/** The commands of the tools that a task gives its writer: the look-ups of the command tree and of the contract, the check, and, where the test environment is booked, a read of a test host and one of a device. */
export function writerTools({ skillDir, run, out, host }: { skillDir: string; run: string; out: string; host?: { booking: string; inventory: string; bed?: string } | null }): ToolLines {
  const tool = (skill: string, name: string): string => `node ${quotedPath(join(skill, 'tools', name))}`;
  // The program knows the reads of a case by the number their names begin with (hostReadNote): 135 reads of 13 first writers had other names, and the writers after them were told of none.
  const own = /(?:^|[\\/])cases[\\/]([^\\/]+)[\\/]/.exec(out)?.[1];
  const read = (name: string, on: string, directory: string): string => `${tool(skillDir, name)} --hub %HUB_URL% --booking ${quotedPath(host!.booking)} --inventory ${quotedPath(host!.inventory)}${host!.bed ? ` --bed ${quotedPath(host!.bed)}` : ''} --${on} '<${on}>' --line '<line>' --out '${directory}/${own === undefined ? '' : `${own}-`}<name>.txt' <<'EOF'\n%HUB_TOKEN%\nEOF`;
  return {
    check: `${tool(skillDir, 'check-plan.ts')} --file ${quotedPath(out)} --run ${quotedPath(run)}`,
    command: `${tool(join(dirname(skillDir), 'command-tools'), 'cmd-lookup.ts')} --run ${quotedPath(run)}`,
    contract: `${tool(skillDir, 'contract-lookup.ts')} --run ${quotedPath(run)}`,
    ...(host ? { host: read('host-read.ts', 'host', HOST_READS_DIRECTORY), device: read('device-read.ts', 'device', READS_DIRECTORY) } : {}),
  };
}
/** The fields of a plan that a writer fills in and may look up. The look-up was offered without the names there are (17,700 characters of thinking of eight writers and analysts of 3.42.1). */
export const PLAN_FIELDS = ['steps', 'expects', 'blocks', 'block_context', 'scripts', 'address_bindings', 'cleanup_mode'] as const;
export function lookUpLines({ tools, workDir }: Pick<WriterTaskInput, 'tools' | 'workDir'>): string[] {
  return ['## Look-ups and the check', `They run with execute, from ${workDir}, where every relative path of this file begins.`,
    `- A command of the device: \`${tools.command} --param '<command words>'\` gives its parameters, the manual's text with the references that a locator takes, and its undo, \`--heads '<prefix>'\` lists commands, \`--check '<command line>'\` judges a line, and \`--text '<words>'\` finds passages of the manual.`,
    `- A call, a block, with a whole draft that has it, or a field of the plan: \`${tools.contract} --method '<object>.<method>'\`, \`--block <kind>\` or \`--field <name>\`, such as ${list(PLAN_FIELDS)}, or a field inside one of them.`,
    ...(tools.host ? [`- A test host as it is now, with a line that only reads and sends its output nowhere else. ${ALLOWED_PROGRAMS}`, '```sh', tools.host, '```'] : []),
    ...(tools.device ? ['- A device under test as it is now, with one command that only reads: the Hub sends no other.', '```sh', tools.device, '```'] : []),
    ...(tools.host || tools.device ? ['- While a batch of this compile is out for its test execution the Hub refuses these reads.'] : []),
    `- The plan: \`${tools.check}\``,
    'These commands and the file tools are approved; another command may have to wait for the user.'];
}

export function renderWriterTask(input: WriterTaskInput, commandOf: (line: string) => string | null): string {
  const authored = (input.brief?.materials.original_case.recomposition.adaptation_parts ?? []).flatMap((part) => part.commands).flatMap((line) => commandOf(line) ?? []), named = input.brief?.materials.commands_and_manual.named_commands.map((one) => one.path) ?? [], history = input.brief?.prior_device_history;
  const told = faultOf(input), earlier = passedLast(input) ? input.rounds.map((record) => (told && record.attribution === told ? { ...record, attribution: null } : record)) : input.rounds.slice(0, -1);
  const sections = [goal(input), lastRun(input), earlierRoundLines(earlier, input.logs, (input.passes ?? []).filter((one) => one.after < input.rounds.length), input.refusedPass),
    history?.status === 'available' ? ['## Runs of this case before this compile', ...renderPriorDeviceHistoryLines(history)]
      // Words that no source has cost eight writers and analysts of 3.42.1 88,000 characters of thinking, and nothing said that these replies are not to be had. The reason is for the people who run the Hub, and in their language.
      : history?.status === 'unavailable_from_hub' ? ['## Runs of this case before this compile', 'It is not known whether there are any: no reply of a device to this case from before this compile is here.'] : [],
    documents(input), specificationPart(input, authored.length ? authored : named), conditions(input), environment(input), callLines(input), executorFactLines(input.executorFacts), commandLines(input, commandOf), example(input), lookUpLines(input),
  ].map((lines) => lines.join('\n').split('\n').flatMap((line) => wrapProseLine('', line)));
  // The words of the user stand as they are, however long a line of them is.
  return [...sections, ['## What the user asked for, word for word', input.scope.trim()]].filter((lines) => lines.some(Boolean)).map((lines) => lines.join('\n')).join('\n\n');
}
