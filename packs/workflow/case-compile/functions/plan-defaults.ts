// What a draft need not say because it follows from what stands in it. A plan with blocks says four times which assertion serves which expected result: in the
// assertion, in criteria, in obligations and in slot_bindings, and the checks compare the copies. In 19 kept drafts these tables held 45 % of the characters, and a
// writer that changed one text had to change it in each. A draft leaves the copies out and the program writes them; a table that stands in the draft is taken as it is.
import { isRecord } from './text.ts';
import { rangeStandsIn } from './number-check.ts';
import type { PlanLoweringProblem } from './generated/skills/command-tools/plan-lowering/index.ts';

type Row = Record<string, unknown>;
/**
 * An expected result of the author: its reference, its sentence, the id of its atom, and whether the author declared a text and an op for it. One cell of the source may have several sentences, each an expected
 * result with a slot of its own (`shared`). They have the reference of the cell in common, so only the atom says which of them is meant, or the part of the cell that is picked: `cell` is the text of the whole
 * cell, and `start` is where the sentence begins in it. In 25 of the 173 cases of one map a cell had two or three.
 */
interface Expected { reference: string; text: string; atom: string | null; declared: boolean; shared: boolean; cell: string; start: number }

const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const word = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
/** The text of a value whose keys stand in one order: a draft is the same draft with its keys in another. */
const sorted = (value: unknown): string => JSON.stringify(value, (_, one: unknown) => (isRecord(one) ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1))) : one));
const same = (a: unknown, b: unknown): boolean => a === b || sorted(a) === sorted(b);
const setOf = (value: unknown): string => JSON.stringify([...new Set(Array.isArray(value) ? value.map(String) : [])].sort());

const slotsOf = (record: unknown): Row[] => rows(isRecord(record) && isRecord(record.expected_results) ? record.expected_results.slots : null);
function expectedOf(item: unknown, record: unknown): Expected[] {
  const fields = isRecord(item) && isRecord(item.fields) ? item.fields : {}, bound = new Set(slotsOf(record).map((slot) => slot.atom_id)), atoms = new Map<string, Row>();
  for (const one of [...rows(fields.source_atoms), ...rows(isRecord(record) && isRecord(record.traceability) ? record.traceability.source_atoms : null)]) if (word(one.id) && !atoms.has(one.id)) atoms.set(one.id, one);
  return rows(fields.expected_nodes).flatMap((node): Expected[] => {
    const { reference, text: cell } = node, declared = node.declaration !== undefined;
    if (!word(reference) || typeof cell !== 'string') return [];
    const held = [...atoms].filter(([, one]) => (one.reference ?? one.quote_ref) === reference), sentences = held.length > 1 ? held.filter(([id, one]) => bound.has(id) && word(one.text)) : [];
    if (!sentences.length) return [{ reference, text: cell, atom: held[0]?.[0] ?? null, declared, shared: false, cell, start: 0 }];
    let from = 0;
    return sentences.map(([atom, one]) => { const text = String(one.text), start = Math.max(cell.indexOf(text, from), 0); from = start + text.length; return { reference, text, atom, declared, shared: true, cell, start }; });
  });
}

const HASH = /[0-9a-f]{8,64}/g;
/** Whether a reference, each hash of which may be cut to its first characters, names this one. */
const names = (short: string, whole: string): boolean => {
  const cut = short.match(HASH) ?? [], full = whole.match(HASH) ?? [];
  return short === whole || cut.length > 0 && short.replace(HASH, '#') === whole.replace(HASH, '#') && full.every((hash, i) => hash.startsWith(cut[i] ?? '-'));
};
/** Where the part of a cell begins and ends that a locator by reference picks, lines first and characters of them then, as the lowering cuts it; null where it picks none. */
function partOf({ line_range: lines, span }: Row, cell: string): [number, number] | null {
  let from = 0, to = cell.length;
  if (Array.isArray(lines)) {
    const ends = [...cell.matchAll(/\r?\n|$/g)], first = Number(lines[0]) - 1, end = ends[Number(lines[1]) - 1], before = ends[first - 1];
    if (first < 0 || !end || first > 0 && !before) return null;
    from = before ? before.index + before[0].length : 0; to = end.index;
  } else if (!Array.isArray(span)) return null;
  return Array.isArray(span) ? [from + Number(span[0]), from + Number(span[1])] : [from, to];
}
/** Whether a locator by reference can mean this one of a cell: where the cell has several, the part it picks lies in the sentence. */
const picks = (locator: Row, one: Expected): boolean => { const part = one.shared ? partOf(locator, one.cell) : null; return !one.shared || part !== null && part[0] >= one.start && part[1] <= one.start + one.text.length; };
const nodeOf = (locator: unknown, expected: readonly Expected[]): Expected | undefined => {
  if (!isRecord(locator)) return undefined;
  const found = expected.filter((one) => (word(locator.reference) ? names(locator.reference, one.reference) && picks(locator, one) : word(locator.atom_id) && one.atom === locator.atom_id));
  return found.length === 1 ? found[0] : undefined;
};
/** The words of the expected result that a locator picks: a part of the cell by reference, a part of the sentence by atom. */
const wordsOf = (locator: unknown, node: Expected): string => (isRecord(locator) && node.shared && word(locator.reference) ? node.cell.slice(...partOf(locator, node.cell) ?? [0]) : isRecord(locator) && Array.isArray(locator.span) ? (word(locator.reference) ? node.cell : node.text).slice(Number(locator.span[0]), Number(locator.span[1])) : node.text).trim();
const nameOf = (one: Expected): string => `${one.atom ?? one.reference} (${JSON.stringify(one.text.length > 60 ? `${one.text.slice(0, 60)}...` : one.text)})`;
const locatorOf = (one: Expected): Row => (one.atom === null ? { reference: one.reference } : { atom_id: one.atom });
/** What the locator of a check can name. `needed`: it cannot be left out there. */
const toName = (expected: readonly Expected[], needed = false): string => `The case has ${expected.map(nameOf).join(', ')}: write locator {"atom_id": "<id>"} with ${expected.length > 1 ? 'one of these ids' : `this id${needed ? '' : ', or leave it out'}`}`;
/** The same for a case; null for one without an expected result. */
export const expectedNames = (item: unknown, record: unknown, needed: boolean): string | null => { const expected = expectedOf(item, record); return expected.length ? toName(expected, needed) : null; };

/** The slots of the recomposed record, each with the assertions of the expected result it stands for. */
function slotsFrom(record: unknown, served: ReadonlyMap<Expected, string[]>, expected: readonly Expected[]): Array<{ slot: string; assertions: string[] }> {
  const atoms = rows(isRecord(record) && isRecord(record.traceability) ? record.traceability.source_atoms : null);
  return slotsOf(record).flatMap((slot) => {
    const atom = atoms.find((one) => one.id === slot.atom_id), reference = word(atom?.quote_ref) ? atom.quote_ref : atom?.reference;
    const one = expected.find(({ atom: id }) => id === slot.atom_id) ?? expected.find((other) => !other.shared && other.reference === reference);
    return word(slot.slot_id) ? [{ slot: slot.slot_id, assertions: one && served.get(one) || [] }] : [];
  });
}
/** What the plan owes to each cell of the source: the assertions of all its sentences. */
const owedFrom = (served: ReadonlyMap<Expected, string[]>, expected: readonly Expected[]): Array<{ expectation: string; status: string; assertions: string[] }> =>
  [...new Set(expected.map((one) => one.reference))].map((reference) => ({ expectation: reference, status: 'asserted', assertions: expected.flatMap((one) => (one.reference === reference ? served.get(one) ?? [] : [])) }));

const isDraft = (draft: Row): boolean => draft.handling === 'handled';
const hasBlocks = (draft: Row): boolean => Array.isArray(draft.blocks) && draft.blocks.length > 0;

/** The draft with what it leaves out. problems: what does not follow from it, each where it is missing. */
export function withDefaults(draft: Row, item: unknown, record: unknown): { plan: Row; problems: PlanLoweringProblem[] } {
  const expected = expectedOf(item, record), problems: PlanLoweringProblem[] = [];
  // Criteria that the executor measures take the place of assertions, and the expected results are bound there.
  if (!isDraft(draft) || !expected.length || draft.execution_requirements !== undefined) return { plan: draft, problems };
  const only = expected.length === 1 ? expected[0]!.shared ? locatorOf(expected[0]!) : { reference: expected[0]!.reference } : undefined, served = new Map<Expected, string[]>(), plan: Row = { ...draft };
  const serves = (node: Expected | undefined, id: string): void => { if (node) served.set(node, [...(served.get(node) ?? []), id]); };
  // Without this the id of a step went on to the form of the record, which then missed a field that the writer is told to leave out.
  const unnamed = (pointer: string, given?: unknown): void => { problems.push({ code: 'invalid_ir', pointer: `${pointer}/locator`, message: `${given === undefined ? 'this check does not say which expected result it serves' : isRecord(given) && word(given.reference) ? 'this locator names a cell of the source with several expected results, and not one of them' : `${JSON.stringify(given)} is no expected result of the case`}. ${toName(expected)}` }); };
  /** A locator that has the id of a step, or the reference of a cell with several expected results and not which of them. */
  const isNone = (locator: unknown, node: Expected | undefined): boolean => node === undefined && isRecord(locator) && (word(locator.reference) ? expected.some((one) => one.shared && names(String(locator.reference), one.reference)) : word(locator.atom_id));
  const reason = (pointer: string, text: unknown, { min, max }: Row): void => { problems.push({ code: 'invalid_ir', pointer: `${pointer}/rationale`, message: `the text ${JSON.stringify(text)}${min === undefined ? '' : ` with a number from ${String(min)} to ${String(max)}`} does not stand in the expected result, so the check needs a rationale: one Chinese sentence that says why this text shows the expected result` }); };
  if (hasBlocks(draft)) {
    const criteria = rows(draft.criteria), ids = new Set(criteria.map((one) => String(one.id)));
    plan.blocks = (draft.blocks as unknown[]).map((block, at) => {
      if (!isRecord(block)) return block;
      const fill = (row: Row, pointer: string): { row: Row; node?: Expected } => {
        const locator = row.locator ?? (word(row.expectation) ? { reference: row.expectation } : only), node = nodeOf(locator, expected);
        if (locator === undefined) { unnamed(pointer); return { row }; }
        if (isNone(locator, node)) { unnamed(pointer, locator); return { row }; }
        return { row: { ...row, locator, ...(row.expectation === undefined && node ? { expectation: node.reference } : {}) }, ...(node ? { node } : {}) };
      };
      if (block.kind === 'EXPECT_FROM' || block.kind === 'CAPTURE_COMPARE') { const { row, node } = fill(block, `/blocks/${at}`); serves(node, String(block.id)); return row; }
      if (!Array.isArray(block.assertions)) return block;
      const filled = block.assertions.map((given: unknown, n) => (isRecord(given) ? { ...fill({ id: `${String(block.id)}_${n + 1}`, output: block.id, op: given.count === undefined ? 'found' : 'found_times', ...given }, `/blocks/${at}/assertions/${n}`), pointer: `/blocks/${at}/assertions/${n}` } : null));
      return { ...block, assertions: block.assertions.map((given: unknown, n) => {
        const one = filled[n];
        if (!one) return given;
        const { rationale, ...row } = one.row, node = one.node;
        serves(node, String(row.id));
        // A check of an absence alone is no proof of an expected result: it stands on the undo of a configuration, and then it has no criterion.
        const alone = row.op === 'not_found' && !filled.some((other) => other && other.node === node && other.row.op !== 'not_found');
        if (!node || node.declared || row.criterion !== undefined || alone) return row;
        const literal = row.literal ?? wordsOf(row.locator, node), said = rationale ?? block.description;
        if (!word(said)) { reason(one.pointer, literal, row); return row; }
        let id = `cr_${String(row.id)}`;
        while (ids.has(id)) id += '_';
        ids.add(id);
        criteria.push({ id, expectation: row.expectation, locator: row.locator, kind: row.op === 'found_times' ? 'count' : 'literal', operator: row.op, literal, ...(row.count === undefined ? {} : { count: row.count }), ...(row.min === undefined ? {} : { min: row.min }), ...(row.max === undefined ? {} : { max: row.max }), rationale: said });
        return { ...row, criterion: id };
      }) };
    });
    if (criteria.length) plan.criteria = criteria;
    if (draft.obligations === undefined) plan.obligations = owedFrom(served, expected);
  } else if (Array.isArray(draft.expects)) {
    const steps = rows(draft.steps), bindings = isRecord(draft.address_bindings) ? draft.address_bindings : {};
    // An address of the environment stands in the text where the sentence of the author has the author's own.
    const asSaid = (text: string): string => text.replace(/\$\{addr:([a-zA-Z0-9_]+)\}/g, (all, key: string) => { const one = bindings[key]; return isRecord(one) && word(one.author_case_literal) ? one.author_case_literal : all; });
    plan.expects = draft.expects.map((given, at) => {
      if (!isRecord(given)) return given;
      const locator = given.locator ?? only, node = nodeOf(locator, expected);
      serves(node, word(given.id) ? given.id : String(at + 1));
      if (locator === undefined) { unnamed(`/expects/${at}`); return given; }
      if (isNone(locator, node)) { unnamed(`/expects/${at}`, locator); return given; }
      const own = given.op !== 'not_found' && node !== undefined && (word(given.text) && !node.text.includes(asSaid(given.text)) || !rangeStandsIn(node.text, given)), basis = given.basis ?? (own ? 'model_judgment' : undefined);
      if (basis === undefined) return { ...given, locator };
      const said = given.rationale ?? steps[Number(given.after) - 1]?.description;
      if (!word(said)) reason(`/expects/${at}`, given.text, given);
      return { ...given, locator, basis, rationale: said };
    });
  } else return { plan, problems };
  // A table of the draft may bind an expected result to something this module does not read as its assertion; what it says is for the checks.
  if (draft.obligations === undefined && draft.slot_bindings === undefined && !problems.length) for (const one of expected) if (!served.has(one))
    problems.push({ code: 'expectation_unchecked', pointer: hasBlocks(draft) ? '/blocks' : '/expects', message: `nothing in the plan checks the expected result ${nameOf(one)}. Each expected result has at least one check whose locator names it` });
  if (draft.slot_bindings === undefined) { const slots = slotsFrom(record, served, expected); if (slots.length) plan.slot_bindings = slots; }
  return { plan, problems };
}

const WHOLE_HASH = /\b([0-9a-f]{12})[0-9a-f]{52}\b/g;
/** A reference with each hash cut to twelve characters, which a locator may cite. */
export const shortReference = (reference: string): string => reference.replace(WHOLE_HASH, '$1');
const DIGEST = '[a-f0-9]{12}(?:[a-f0-9]{52})?(?![a-f0-9])', RECORD_NUMBER = new RegExp(`(?:run|usr|exe)_[a-z0-9]{26}\\b|(?:src|rec):${DIGEST}|tree:${DIGEST}(?:/(?:(?!tree:)[^\\s@])*@${DIGEST}|/[^\\s，；。]+)?`, 'gu');
/** A text of the machine as one line that a person can read: the reports of a delivery carry no record numbers, whole or cut short. */
export const plainWords = (text: string): string => text.replace(RECORD_NUMBER, '（对应记录见机器资料）').replace(/\s+/g, ' ').trim();
/** Every locator of a draft with its reference cut short: 44 of them held 9,000 characters of one draft, most of it hashes. */
const withShortReferences = (value: unknown): unknown => (Array.isArray(value) ? value.map(withShortReferences) : !isRecord(value) ? value
  : Object.fromEntries(Object.entries(value).map(([key, one]) => [key, /^(?:precondition_)?locator$/.test(key) && isRecord(one) && word(one.reference) ? { ...one, reference: shortReference(one.reference) } : withShortReferences(one)])));
/** One link for each block that has any, to an observation that checks something where there is one: the checks ask for no more, and a writer that moved one observation had 24 rows to change. */
function fewerLinks(blocks: unknown, context: unknown): unknown {
  if (!isRecord(context) || !Array.isArray(context.causal_links)) return context;
  const links = rows(context.causal_links), checked = new Set(rows(blocks).filter((block) => rows(block.assertions).length > 0).map((block) => block.id)), known = new Set(rows(blocks).map((block) => block.id));
  if (links.length !== context.causal_links.length || links.some((link) => !known.has(link.from) || !known.has(link.to))) return context;
  const kept = [...new Set(links.map((link) => link.from))].map((from) => { const own = links.filter((link) => link.from === from); return own.find((link) => checked.has(link.to)) ?? own[0]; });
  return kept.length === links.length ? context : { ...context, causal_links: kept };
}

/**
 * A draft as its next writer gets it: without the copies that withDefaults makes again, and without what was said for the round before. A copy that says something else stays, with what
 * belongs to it.
 */
export function withoutDefaults(draft: Row, item: unknown, record: unknown): Row {
  if (!isDraft(draft)) return draft;
  const { text: _story, ...told } = draft, brief = withShortReferences(hasBlocks(draft) && draft.block_context !== undefined ? { ...told, block_context: fewerLinks(draft.blocks, draft.block_context) } : told) as Row;
  const short = withoutCopies(brief, item, record);
  return same(short, draft) ? draft : short;
}
function withoutCopies(draft: Row, item: unknown, record: unknown): Row {
  const expected = expectedOf(item, record);
  if (!expected.length || draft.execution_requirements !== undefined) return draft;
  const only = expected.length === 1, plan: Row = { ...draft }, served = new Map<Expected, string[]>();
  /** The check without its locator and expectation where they follow, and with the short one where they do not. */
  const shorter = (row: Row, id: string): Row => {
    const node = nodeOf(row.locator, expected), { locator, expectation, ...rest } = row;
    if (!node || expectation !== undefined && expectation !== node.reference) return row;
    served.set(node, [...(served.get(node) ?? []), id]);
    const part = isRecord(locator) && (locator.span !== undefined || locator.line_range !== undefined);
    return part ? { ...rest, locator } : only ? rest : { ...rest, locator: locatorOf(node) };
  };
  if (hasBlocks(draft)) {
    const criteria = rows(draft.criteria), uses = new Map<string, number>(), gone = new Set<string>();
    for (const block of rows(draft.blocks)) for (const one of [block, ...rows(block.assertions)]) if (word(one.criterion)) uses.set(one.criterion, (uses.get(one.criterion) ?? 0) + 1);
    plan.blocks = (draft.blocks as unknown[]).map((block) => {
      if (!isRecord(block)) return block;
      if (block.kind === 'EXPECT_FROM' || block.kind === 'CAPTURE_COMPARE') { shorter(block, String(block.id)); return block; }
      if (!Array.isArray(block.assertions)) return block;
      return { ...block, assertions: block.assertions.map((given: unknown) => {
        if (!isRecord(given)) return given;
        const said = criteria.filter((one) => one.id === given.criterion), one = said[0], node = nodeOf(given.locator, expected);
        const copy = said.length === 1 && uses.get(String(given.criterion)) === 1 && node !== undefined && !node.declared && one!.expectation === given.expectation && same(nodeOf(one!.locator, expected), node) && one!.operator === given.op
          && one!.literal === (given.literal ?? wordsOf(given.locator, node)) && one!.count === given.count && one!.min === given.min && one!.max === given.max && one!.relation === undefined && one!.kind === (given.op === 'found_times' ? 'count' : 'literal')
          && (given.op !== 'not_found' || rows(block.assertions).some((other) => other.op !== 'not_found' && same(nodeOf(other.locator, expected), node)));
        const row = shorter(given, String(given.id)), { criterion: _criterion, ...rest } = row;
        if (copy) gone.add(String(given.criterion));
        const kept: Row = copy ? { ...rest, ...(one!.rationale === block.description ? {} : { rationale: one!.rationale }) } : row;
        if (kept.output === block.id) delete kept.output;
        return kept;
      }) };
    });
    const left = criteria.filter((one) => !gone.has(String(one.id)));
    if (left.length) plan.criteria = left; else delete plan.criteria;
    const owed = rows(draft.obligations), derived = owedFrom(served, expected);
    if (owed.length === derived.length && derived.every((cell) => owed.some((one) => one.expectation === cell.expectation && one.status === cell.status && one.missing === undefined && one.next_action === undefined && setOf(one.assertions) === setOf(cell.assertions)))) delete plan.obligations;
  } else if (Array.isArray(draft.expects)) {
    plan.expects = draft.expects.map((given, at) => (isRecord(given) ? shorter(given, word(given.id) ? given.id : String(at + 1)) : given));
    const again = withDefaults({ ...plan, expects: rows(plan.expects).map(({ basis: _basis, ...rest }) => rest) }, item, record).plan;
    if (same(rows(again.expects).map((one) => one.basis), rows(draft.expects).map((one) => one.basis))) plan.expects = rows(plan.expects).map(({ basis: _basis, ...rest }) => rest);
  }
  const derived = slotsFrom(record, served, expected), bound = rows(draft.slot_bindings);
  if (derived.length && bound.length === derived.length && derived.every((slot) => slot.assertions.length > 0 && bound.some((one) => one.slot === slot.slot && setOf(one.assertions) === setOf(slot.assertions)))) delete plan.slot_bindings;
  return plan;
}
