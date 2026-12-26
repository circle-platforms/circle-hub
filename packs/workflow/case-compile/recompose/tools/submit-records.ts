import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { realpathSync } from 'node:fs';
import { open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { getRetrying, readSubmittedItemFiles, readTokenFromStdin, requireBearerToken, submitResultRetrying, type RetryControl } from '../functions/hub-retry.ts';
import { heaviestAction } from '../functions/recompose-check.ts';
import { CallFailure, inEnglish, isRecord, parseCliOptions } from '../functions/text.ts';
import RECOMPOSE_FORMAT from '../tables/recompose-format.json' with { type: 'json' };

const SHOWN_CHARS = 12_000;
type Row = { [key: string]: any };
const list = (value: unknown): Row[] => Array.isArray(value) ? value as Row[] : [];

const onward = (atom: string) => ({ action: '进入编写', object: atom, owner: '编写模型', due: '编写提交之前' });

const ALLOWED_RECOMPOSE_FILE_KEYS = new Set(['item', 'method', 'slots', 'preconditions', 'branch_conditions', 'adapted', 'parameter_bindings', 'postconditions', 'open_issues', 'intent', 'expectation', 'candidates', 'execution_context', 'execution_parts']);
const FULL_SCHEMA_KEYS = new Set(['schema', 'test_case_identifier', 'test_objective', 'traceability', 'test_inputs', 'expected_results', 'case', 'contract', 'atoms', 'expectation_slots', 'coverage', 'ledgers', 'sources']);
const LISTS = ['slots', 'preconditions', 'branch_conditions', 'adapted', 'parameter_bindings', 'postconditions', 'open_issues', 'candidates'] as const;
const RECOMPOSE_METHOD_KINDS: readonly string[] = RECOMPOSE_FORMAT.method_kinds;
const METHOD_FORM = `It takes an object with kind (${RECOMPOSE_METHOD_KINDS.join(', ')}), text, sources and basis`;

const shown = (value: unknown): string => { const text = JSON.stringify(value) ?? 'absent'; return text.length > 200 ? `${text.slice(0, 200)}...` : text; };
/** A place in the file that a recomposer wrote, as the check of the record writes it too: `adapted[0].commands[1]`. */
export const placeOf = (path: string): string => path.split('/').slice(1).map((key, n) => (/^\d+$/.test(key) ? `[${key}]` : `${n ? '.' : ''}${key}`)).join('');
/** What stands at a place of the file and cannot stand there, and what is taken in its place. `why` goes on from the value. */
const refused = (label: string, path: string, value: unknown, why: string, taken: string): CallFailure =>
  new CallFailure('invalid_parameters', `${label}: ${placeOf(path)} is ${shown(value)}${why}`, taken, { path });

export function assertValidRecomposeShape(value: unknown, contextLabel: string, requireItem: boolean): Row {
  if (!isRecord(value)) throw new CallFailure('invalid_parameters', `${contextLabel} is ${shown(value)}`, 'It takes one JSON object with item and method');
  const extra = Object.keys(value).filter((key) => !ALLOWED_RECOMPOSE_FILE_KEYS.has(key));
  if (extra.length) throw new CallFailure('invalid_parameters', `${contextLabel} has ${extra.join(', ')}, which the file does not take${extra.some((key) => FULL_SCHEMA_KEYS.has(key)) ? ': the tool builds the full recompose-record@2 from it' : ''}`, `Allowed: ${[...ALLOWED_RECOMPOSE_FILE_KEYS].join(', ')}`, { path: `/${extra[0]}` });
  for (const list of LISTS) {
    const rows = value[list];
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) throw refused(contextLabel, `/${list}`, rows, '', 'It takes a list of rows');
    for (const [index, row] of rows.entries()) if (!isRecord(row)) throw refused(contextLabel, `/${list}/${index}`, row, '', 'It takes an object');
  }
  for (const list of ['preconditions', 'adapted'] as const) for (const [index, row] of (value[list] as Row[] | undefined ?? []).entries()) {
    if (Object.hasOwn(row, 'parts')) throw refused(contextLabel, `/${list}/${index}/parts`, row.parts, ', a field that the tool writes into the full record', 'Leave it out: each condition and each adaptation is a row of its own');
  }
  if (requireItem && (typeof value.item !== 'string' || !value.item)) throw refused(contextLabel, '/item', value.item, '', 'It takes the `id` at the top level of the item file');
  if (!isRecord(value.method)) throw refused(contextLabel, '/method', value.method, '', METHOD_FORM);
  if (typeof value.method.kind !== 'string' || !RECOMPOSE_METHOD_KINDS.includes(value.method.kind)) throw refused(contextLabel, '/method/kind', value.method.kind, '', `Allowed: ${RECOMPOSE_METHOD_KINDS.join(', ')}`);
  return value as Row;
}

const statusFromState = (state: string | undefined): 'declared' | 'missing' | 'unmet' =>
  state === 'conflict' ? 'unmet' : state === 'missing_prerequisite' || state === 'underdetermined' ? 'missing' : 'declared';

function lowerPrecondition(aid: string, pre?: Row, defaultId = `pre-${aid}`): Row {
  const state = pre?.adjudication_state ?? pre?.state ?? 'settled';
  const status = pre?.status ?? statusFromState(state);
  // A row with a quote may leave its own words out: then the quote is what its readers are shown.
  const summary = pre ? pre.summary ?? pre.reason ?? (typeof pre.quote === 'string' ? `“${pre.quote}”` : undefined) : '模型没有提出缺口';
  return {
    id: pre?.id ?? defaultId,
    atom_id: aid,
    ...(pre?.quote !== undefined ? { quote: pre.quote } : {}),
    ...(summary !== undefined ? { summary } : {}),
    status,
    source_refs: pre?.source_refs ?? pre?.prerequisites ?? [],
    adjudication_state: state,
    adjudicated_by: pre?.adjudicated_by ?? null,
    exit: pre?.exit !== undefined ? pre.exit : onward(aid),
    ...(pre?.conflicts !== undefined ? { conflicts: pre.conflicts } : {}),
    ...(pre?.conflict_field !== undefined ? { conflict_field: pre.conflict_field } : {}),
    ...(pre?.missing_fact !== undefined ? { missing_fact: pre.missing_fact } : {}),
    ...(pre?.next_action !== undefined ? { next_action: pre.next_action } : {}),
  };
}

// Retain the complete child that poses the greatest unresolved condition. Equal ranks
// keep the first actual child rather than inventing a combined adjudication.
function preconditionRank(part: Row): number {
  const states = ['settled', 'missing_prerequisite', 'underdetermined', 'conflict'];
  return states.indexOf(part.adjudication_state) * 2 + Number(part.status === 'unmet' || part.status === 'missing');
}

function combinedPrecondition(aid: string, rows: readonly Row[], usedIds: Set<string>): Row {
  if (rows.length <= 1) return lowerPrecondition(aid, rows[0]);
  const parts = rows.map((pre, index) => {
    if (pre.id !== undefined && pre.id !== null) return lowerPrecondition(aid, pre);
    const base = `pre-${aid}-${index + 1}`;
    let id = base;
    for (let n = 2; usedIds.has(id); n++) id = `${base}-${n}`;
    usedIds.add(id);
    return lowerPrecondition(aid, pre, id);
  });
  const parent = parts.reduce((worst, part) => preconditionRank(part) > preconditionRank(worst) ? part : worst);
  return { ...parent, parts };
}

type AdaptedEntry = { index: number; part: Row };

function combinedAdaptation(named: string, entries: readonly AdaptedEntry[]): Row {
  if (entries.length === 1) return entries[0]!.part;
  const parts = entries.map(({part}) => part);
  const first = parts[0]!, parent: Row = { ...first };
  for (const { index, part } of entries.slice(1)) for (const field of ['source_of_value', 'authority'] as const) {
    if (part[field] !== first[field]) throw refused(`Test case ${named}`, `/adapted/${index}/${field}`, part[field], ', and the rows of one step have the same', `Allowed: ${shown(first[field])}, as in the first row of the step`);
  }
  // Each row keeps its own kind. The step as a whole has the one that changes the most of what the author wrote, so that a change of a parameter is told of whatever stands beside it.
  parent.action = heaviestAction(parts);
  // Preserve every occurrence, including duplicate commands and evidence, in the
  // order written by the model. The individual parts retain their own relationships.
  for (const field of ['commands', 'command_refs', 'equivalence_refs', 'conditions', 'changes'] as const) {
    const values: unknown[] = [];
    let present = false;
    for (const { index, part } of entries) {
      if (part[field] === undefined) continue;
      if (!Array.isArray(part[field])) throw refused(`Test case ${named}`, `/adapted/${index}/${field}`, part[field], '', 'It takes a list');
      present = true;
      values.push(...part[field]);
    }
    if (present) parent[field] = values;
  }
  for (const field of ['adapted_text', 'equivalence_reason'] as const) {
    const values: string[] = [];
    for (const { index, part } of entries) {
      if (part[field] === undefined) continue;
      if (typeof part[field] !== 'string') throw refused(`Test case ${named}`, `/adapted/${index}/${field}`, part[field], '', 'It takes a text');
      values.push(part[field]);
    }
    if (values.length) parent[field] = values.join('\n');
  }
  parent.load_bearing = parts.some(part => part.load_bearing === true);
  return { ...parent, parts };
}

export function recordFor(item: Row, file: Row, model: string): Row {
  const fields = item.fields ?? {}, atoms = list(fields.atoms);
  const named = [fields.case_id, atoms.find((a) => a.kind === 'intent')?.text].filter(Boolean).join(' ') || 'unknown id/title';
  assertValidRecomposeShape(file, `Test case ${named}`, false);
  const atom = (id: unknown) => atoms.find((a) => a.id === id);
  const quote = (a: Row | undefined) => a === undefined ? undefined : { text: a.text, quote_ref: a.reference, verbatim: true };
  const expectations = atoms.filter((a) => a.kind === 'expectation');
  /** A row of the file names an atom that cannot stand there. */
  const foreign = (list: string, index: number, id: unknown, what: string, among: readonly Row[]): CallFailure =>
    refused(`Test case ${named}`, `/${list}/${index}/atom_id`, id, `, which is no ${what} of this test case`, `Allowed: ${among.map((a) => a.id).join(', ') || 'none, it has no such atom'}`);
  const given = new Map<string, Row>();
  for (const [index, slot] of list(file.slots).entries()) {
    const aid = slot.atom_id ?? slot.atom;
    if (given.has(aid)) throw refused(`Test case ${named}`, `/slots/${index}/atom_id`, aid, ', which an earlier row has', 'It takes one row for each expectation');
    given.set(aid, slot);
  }
  for (const [index, id] of [...given.keys()].entries()) if (!expectations.some((a) => a.id === id)) throw foreign('slots', index, id, 'expectation', expectations);
  const slots = expectations.map((a, index) => {
    const raw = given.get(a.id);
    const evidence = Array.isArray(raw?.evidence_refs) ? raw.evidence_refs : Array.isArray(raw?.evidence) ? raw.evidence : [];
    return {
      slot_id: raw?.slot_id ?? raw?.slot ?? `e${index + 1}`,
      atom_id: a.id,
      knowledge_location: raw?.knowledge_location ?? 'has_verification_knowledge',
      evidence_refs: evidence,
      proposal: raw?.proposal ?? null,
      ...(raw?.criterion_id !== undefined ? { criterion_id: raw.criterion_id } : {}),
    };
  });
  const mapped: { [atom: string]: string[] } = {}, unmapped: string[] = [];
  for (const a of atoms) {
    const targets = a.kind === 'expectation' ? slots.filter((slot) => slot.atom_id === a.id)
      : a.kind === 'intent' ? slots
        : slots.filter((slot) => (atom(slot.atom_id)?.after ?? []).includes(a.id));
    if (targets.length) mapped[a.id] = targets.map((slot) => slot.slot_id); else unmapped.push(a.id);
  }
  const preByAtom = new Map<string, Row[]>(), extraPre: Row[] = [];
  for (const [index, pre] of list(file.preconditions).entries()) {
    const aid = pre.atom_id ?? pre.atom;
    if (aid !== undefined) {
      if (atom(aid) === undefined) throw foreign('preconditions', index, aid, 'atom', atoms);
      const rows = preByAtom.get(aid);
      if (rows) rows.push(pre); else preByAtom.set(aid, [pre]);
    // Records of earlier packs have conditions of the whole case, with an id and a status of their own.
    } else if (pre.id === undefined && pre.status === undefined) throw foreign('preconditions', index, aid, 'atom', atoms);
    else extraPre.push(pre);
  }
  // Generated IDs must not collide with explicit IDs or with default IDs on other
  // atoms. Explicit IDs are retained exactly as supplied, even if repeated.
  const usedPreIds = new Set<string>([
    ...atoms.map(a => `pre-${a.id}`),
    ...list(file.preconditions).flatMap(pre => typeof pre.id === 'string' ? [pre.id] : []),
  ]);
  const candidates = list(file.candidates).map((row) => ({ found_by: model, ...row, signing_authority: false }));
  const actionAtoms = atoms.filter((a) => a.kind === 'action');
  const adaptedByAtom = new Map<string, AdaptedEntry[]>();
  for (const [index, row] of list(file.adapted).entries()) {
    const aid = row.atom_id ?? row.atom;
    if (!actionAtoms.some((a) => a.id === aid)) throw foreign('adapted', index, aid, 'action', actionAtoms);
    const { atom: _a, atom_id: _aid, text: adText, ...rest } = row;
    const part = { commands: [], equivalence_refs: [], load_bearing: false, conditions: [], source_of_value: atom(aid)?.reference, ...(adText !== undefined ? { adapted_text: adText } : {}), ...rest };
    const entries = adaptedByAtom.get(aid);
    if (entries) entries.push({ index, part }); else adaptedByAtom.set(aid, [{ index, part }]);
  }
  const bindingsByAtom = new Map<string, Row[]>();
  const defaultActionId = actionAtoms[0]?.id ?? atoms[0]?.id;
  for (const [index, row] of list(file.parameter_bindings).entries()) {
    const aid = row.atom_id ?? row.atom ?? defaultActionId;
    if (atom(aid) === undefined) throw foreign('parameter_bindings', index, aid, 'atom', atoms);
    const { atom: _a, atom_id: _aid, ...rest } = row, literal: unknown = rest.original_literal;
    // Bindings of earlier packs name a slot, a kind or a seat in the place of the address.
    if (literal === undefined && [rest.slot, rest.kind, rest.seat].every((one) => one === undefined)) throw refused(`Test case ${named}`, `/parameter_bindings/${index}/original_literal`, literal, '', 'It takes an address as the author wrote it, without a mask or a port');
    const kind = rest.kind ?? (rest.seat || literal !== undefined ? 'seat_address' : 'catalog_value');
    // An address of the author is told by itself: no program reads the name of its seat, and the family is seen in the address.
    const version = typeof literal === 'string' ? isIP(literal.trim()) : 0, told = version ? { slot: `address_${index + 1}`, seat: 'author_host', address_family: `ipv${version}` } : {};
    if (literal !== undefined && !version && rest.address_family === undefined && kind === 'seat_address') throw refused(`Test case ${named}`, `/parameter_bindings/${index}/original_literal`, literal, ', which is no IP address', 'It takes an address as the author wrote it, without a mask or a port');
    const seat = rest.seat ?? told.seat, family = rest.address_family ?? told.address_family;
    const binding = kind === 'seat_address'
      ? { slot: rest.slot ?? told.slot, kind, ...(seat !== undefined ? { seat } : {}), ...(family !== undefined ? { address_family: family } : {}), ...(literal !== undefined ? { original_literal: literal } : {}), ...(rest.description !== undefined ? { description: rest.description } : {}) }
      : { decided_by: model, ...(rest.value_ref !== undefined ? { source_of_value: rest.value_ref } : {}), ...rest, kind };
    bindingsByAtom.set(aid, [...(bindingsByAtom.get(aid) ?? []), binding]);
  }
  const postByAtom = new Map<string, Row>();
  for (const [index, post] of list(file.postconditions).entries()) {
    const aid = post.action_atom_id;
    if (postByAtom.has(aid)) throw refused(`Test case ${named}`, `/postconditions/${index}/action_atom_id`, aid, ', which an earlier row has', 'It takes one row for each action');
    postByAtom.set(aid, post);
  }
  const reqRefs = [...new Set([...list(file.method?.sources), ...slots.flatMap((s) => list(s.evidence_refs))].filter((v: unknown): v is string => typeof v === 'string' && v !== ''))];
  return {
    schema: 'recompose-record@2',
    ...(Array.isArray(fields.path_nodes) ? {path: fields.path_nodes} : {}),
    ...(file.execution_parts !== undefined ? { execution_parts: file.execution_parts } : {}),
    ...(file.execution_context !== undefined ? { execution_context: file.execution_context } : {}),
    test_case_identifier: { id: fields.case_id, source_ref: fields.source_ref, node: fields.node },
    test_objective: quote(atom(file.intent) ?? atoms.find((a) => a.kind === 'intent') ?? actionAtoms[0]),
    traceability: {
      source_atoms: atoms.map((a) => ({ id: a.id, kind: a.kind, text: a.text, quote_ref: a.reference, span: [a.start, a.end] })),
      coverage: { author_atoms: atoms.map((a) => a.id), mapped, unmapped },
      governing_sources: [],
      candidates,
      requirement_refs: reqRefs,
    },
    preconditions: [
      ...atoms.map(a => combinedPrecondition(a.id, preByAtom.get(a.id) ?? [], usedPreIds)),
      ...extraPre,
    ],
    ...(file.branch_conditions !== undefined ? { branch_conditions: file.branch_conditions } : {}),
    test_inputs: {
      actions: actionAtoms.map((a) => ({
        atom_id: a.id,
        text: a.text,
        quote_ref: a.reference,
        span: [a.start, a.end],
        ...(adaptedByAtom.has(a.id) ? { adaptation: combinedAdaptation(named, adaptedByAtom.get(a.id)!) } : {}),
        parameter_bindings: bindingsByAtom.get(a.id) ?? [],
      })),
    },
    expected_results: {
      statement: quote(atom(file.expectation) ?? expectations[0]),
      method: file.method?.kind === 'missing' ? { text: null, sources: [], basis: null, ...file.method } : file.method,
      slots,
    },
    postconditions: actionAtoms.map((a) => ({
      action_atom_id: a.id,
      policy_expectation: postByAtom.get(a.id)?.policy_expectation ?? 'unknown',
      source_refs: Array.isArray(postByAtom.get(a.id)?.source_refs) ? postByAtom.get(a.id)?.source_refs ?? [] : [],
    })),
    status: 'pass',
    open_issues: list(file.open_issues).map((row, index) => {
      if (row.atom_id !== undefined && atom(row.atom_id) === undefined) throw foreign('open_issues', index, row.atom_id, 'atom', atoms);
      return openIssue(row);
    }),
  };
}

/**
 * A row of open_issues as the record holds it. The file names its atom as every other row does, and who settles it is known from the row: the writer of the plan,
 * or the author where he is contradicted by himself or by the specification (tables/recompose-format.json). What the file says itself stays.
 */
function openIssue(row: Row): Row {
  const { atom_id, ...issue } = row, contradicted = issue.contradicting_sentences !== undefined || issue.quote !== undefined && issue.specification_unsupported === undefined;
  return { ...(atom_id === undefined ? {} : { atom: atom_id }), ...RECOMPOSE_FORMAT.open_issue[contradicted ? 'author' : 'writer'], ...issue };
}

/** Whole textual evidence sources explicitly frozen into this run. The model's citations alone grant no access. */
export function boundEvidenceSources(run?: Row): ReadonlyMap<string, string> {
  const sources = new Map<string, string>();
  const conflicting = new Set<string>();
  for (const source of list(run?.sources)) {
    if (!isRecord(source) || source.slot !== 'evidence' || source.role !== 'expected' ||
      typeof source.reference !== 'string' || !/^src:[a-f0-9]{64}$/.test(source.reference) ||
      typeof source.media_type !== 'string') continue;
    const prior = sources.get(source.reference);
    if (prior !== undefined && prior !== source.media_type) conflicting.add(source.reference);
    sources.set(source.reference, source.media_type);
  }
  // The Hub's whole-source resolution accepts these textual media types.
  for (const [reference, mediaType] of sources) {
    const media = mediaType.split(';', 1)[0]!.trim().toLowerCase();
    const textual = media.startsWith('text/') || ['application/json', 'application/xml', 'application/javascript', 'application/yaml', 'application/x-yaml', 'application/toml'].includes(media) ||
      media.endsWith('+json') || media.endsWith('+xml');
    if (!textual || conflicting.has(reference)) sources.delete(reference);
  }
  return sources;
}

function citedEvidence(data: Row, sources: ReadonlyMap<string, string>): string[] {
  const refs = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
  const conditions = [...list(data.preconditions).flatMap((row) => (Array.isArray(row.parts) ? list(row.parts) : [row])), ...list(data.branch_conditions)];
  // The manual is read for a quote alone. A ground that cannot be read has the whole hand-in refused, and the rows without a quote cite many places.
  const quoted = conditions.filter((row) => row.quote !== undefined).flatMap((row) => refs(row.source_refs)).filter((ref): ref is string => typeof ref === 'string' && ref.startsWith('tree:'));
  const cited: unknown[] = [
    ...refs(data.expected_results?.method?.sources),
    ...list(data.expected_results?.slots).flatMap(slot => refs(slot.evidence_refs)),
    ...list(data.traceability?.governing_sources).map(row => row.ref),
    ...list(data.traceability?.candidates).map(row => row.ref),
    ...conditions.flatMap((row) => refs(row.source_refs)),
    ...list(data.postconditions).flatMap(row => refs(row.source_refs)),
    ...list(data.open_issues).map(row => row.source_ref),
    ...list(data.test_inputs?.actions).flatMap(action => [
      ...refs(action.adaptation?.equivalence_refs),
      action.adaptation?.source_of_value,
      action.adaptation?.authority,
      ...list(action.parameter_bindings).flatMap(binding => [binding.value_ref, binding.source_of_value, binding.authority]),
    ]),
  ];
  return [...new Set([...cited.filter((ref): ref is string => typeof ref === 'string' && sources.has(ref)), ...quoted])];
}

export function itemSubmission(item: Row, file: Row, model: string, run?: Row): Row {
  const data = recordFor(item, file, model);
  const method = typeof data.expected_results?.method?.text === 'string' ? data.expected_results.method.text.trim() : '';
  const atoms: Row[] = data.traceability?.source_atoms ?? [];
  const grounds = citedEvidence(data, boundEvidenceSources(run));
  return { item: item.id, handling: 'handled', slots: { record: [{ text: method ? `验证方法：${method}` : '没有写出验证方法', ...(grounds.length ? { grounds } : {}), quotes: atoms.map((a: Row) => ({ reference: a.quote_ref, text: a.text })), data }] } };
}

export function submissionFor(run: Row, files: Row[], model: string, partial = false): Row {
  const items = list(run.items), byId = new Map(items.map((item) => [item.id, item]));
  const byFile = new Map<string, Row>();
  for (const file of files) {
    if (!byId.has(file.item)) throw new CallFailure("invalid_parameters", `Record item ${String(file.item)} does not belong to this recomposition run`, "Submit only items present in this run's downloaded items");
    byFile.set(file.item, file);
  }
  const missingCount = items.filter((item) => !byFile.has(item.id)).length;
  if (missingCount && !partial) throw new CallFailure("invalid_parameters", `Missing recomposed records for ${missingCount} test case(s); write one file per case for batch submit`, "Add compact records for missing cases and resubmit; for single-case pipeline submit, pass --partial yes");
  return {
    run: run.run, model,
    // Retain every frozen item in order so incremental --partial submissions satisfy W07 firstDeclarationGrowth without spending repair rounds.
    items: items.map((item) => {
      const file = byFile.get(item.id);
      return file ? itemSubmission(item, file, model, run) : { item: item.id, handling: 'handled', slots: { record: [] } };
    }),
  };
}

/** Whether the process that wrote a lock is gone: one that was stopped while it handed in leaves its lock, and the next one waited ten minutes for it until its caller gave up (2026-12-25). Of a lock without a process number nothing is known. */
async function abandoned(lock: string): Promise<boolean> {
  const pid = Number(/^(\d+) /.exec(await readFile(lock, 'utf8').catch(() => ''))?.[1]);
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return false; } catch (error) { return (error as NodeJS.ErrnoException).code === 'ESRCH'; }
}

export async function withRecordsLock<T>(directory: string, work: () => Promise<T>, options: { waitMs: number; staleMs: number; stepMs: number } = { waitMs: 20 * 60_000, staleMs: 30 * 60_000, stepMs: 500 }): Promise<T> {
  const lock = join(directory, '.submit.lock');
  const started = Date.now();
  for (;;) {
    try {
      const handle = await open(lock, 'wx', 0o600);
      try { await handle.writeFile(`${process.pid} ${new Date().toISOString()}\n`); } finally { await handle.close(); }
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return await work();
      if (code !== 'EEXIST') throw error;
      const age = await stat(lock).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (age > options.staleMs || await abandoned(lock)) { await rm(lock, { force: true }); continue; }
      if (Date.now() - started > options.waitMs) { const waited = Math.round((Date.now() - started) / 1000); throw new CallFailure('occupied', `另一次提交占着 ${lock}（已经等了 ${waited} 秒）`, '等那次提交结束后重试；确认没有提交在进行，就删除这个锁文件后重试', inEnglish(`Another submission holds ${lock} (waited ${waited}s)`, 'Wait for that submission to finish and rerun; if none is active, delete the lock file and rerun')); }
      await new Promise((done) => setTimeout(done, options.stepMs));
    }
  }
  try { return await work(); } finally { await rm(lock, { force: true }); }
}

export async function main(argv: string[], readToken: () => Promise<string> = readTokenFromStdin, retry?: RetryControl, lockOptions?: Parameters<typeof withRecordsLock>[2]): Promise<number> {
  try {
    const args = parseCliOptions(argv, { hub: true, run: true, model: true, records: true, partial: false }, 'submit-records.ts --hub <MCP URL> --run <run ID> --model <model ID> --records <records dir> [--partial yes]') as Record<string, string>;
    if (!RUN_ID.test(args.run)) throw new CallFailure("invalid_parameters", '--run 不是运行的编号', '用用例重组运行的编号写 --run 后重试', inEnglish('--run is not a valid run ID', 'Pass the recomposition run ID as --run and retry'));
    if (args.partial !== undefined && args.partial !== 'yes') throw new CallFailure("invalid_parameters", `--partial 只能写 yes（收到 ${args.partial.slice(0, 40)}）`, '只交一部分用例的记录时写 --partial yes，全部一起交时不写', inEnglish(`--partial accepts only "yes" (got ${args.partial.slice(0, 40)})`, 'Pass --partial yes for single-case pipeline submit; omit --partial for batch submit'));
    const origin = parseHubOrigin(args.hub);
    return await withRecordsLock(args.records, async () => {
    const files = await readSubmittedItemFiles(args.records, {
      flag: 'records',
      itemKind: '用例重组记录',
      repairHint: '再做用例重组',
      validateItem: (value, fileName) => assertValidRecomposeShape(value, `--records/${fileName}`, true),
    });
    const bearer = await requireBearerToken(readToken);
    const bytes = await getRetrying(`${origin}/run-export/${args.run}/run`, bearer, retry);
    let exported: any;
    try { exported = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw new CallFailure('temporarily_unavailable', 'Hub 返回的运行导出不是合法的 UTF-8 JSON', '请维护者恢复这个运行的导出后重试', inEnglish('Run export is not valid UTF-8 JSON', 'Ask maintainer to restore run export, then retry')); }
    if (exported?.schema !== 'run-export@1' || exported.run?.run !== args.run) throw new CallFailure("temporarily_unavailable", 'Hub 返回的运行导出不完整，或者不是这个运行的', '请维护者检查这个运行的导出后重试', inEnglish('Hub returned an incomplete or mismatched run export', 'Ask maintainer to check run-export@1 schema and run ID, then retry'));
    const { text, failed } = await submitResultRetrying(origin, bearer, submissionFor(exported.run, files, args.model, args.partial === 'yes'), retry);
    const path = join(args.records, `answer-${Date.now()}-${process.pid}.txt`);
    await writeFile(path, Buffer.from(text), { flag: 'wx', mode: 0o600 });
    process.stdout.write(`Submitted ${files.length} recomposed ${files.length === 1 ? 'record' : 'records'} to Hub\n${text.slice(0, SHOWN_CHARS)}\n${text.length > SHOWN_CHARS ? `Hub reply ${text.length} chars; 全文在 ${path} (read in chunks)\n` : `全文在 ${path}\n`}`);
    return failed ? 1 : 0;
    }, lockOptions);
  } catch (error) { process.stderr.write(formatClientCallError(error) + '\n'); return 1; }
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
