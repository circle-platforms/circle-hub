// node scripts/real/accept/number-mindmap-copy.ts --manifest <file> --out <new directory>
// Paths in the manifest are relative to it. The caller pins the verified profile and each original.
// Manifest: {profile:{file,sha256},rule,documents:[{document_id,file,sha256,selectors}],
//            reserved_ids?:string[],prior_receipts?:[{file,sha256}]}. The document ID is the
// caller's source-system ID as decimal text. Select "all" or a list of canonical n/ selectors.
// The copies and mapping are private, never uploaded.
import { createHash } from 'node:crypto';
import { constants, mkdirSync, openSync, closeSync, fstatSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { Sha256 } from '../../../contracts/src/common.ts';
import { parseStrictJson } from '../../../contracts/src/sync-json.ts';
import { kityminderParser, type KityMinderModel } from '../../../packs/skill/mindmap-format/functions/kityminder.ts';
import { readMindmapCases, type CaseRule } from '../../../packs/workflow/case-compile/functions/generated/skills/mindmap-format/case-structure/index.ts';
import { isRecord } from '../../../packs/workflow/case-compile/functions/text.ts';
import workflow from '../../../packs/workflow/case-compile/workflow.json' with { type: 'json' };

const pinned = z.strictObject({ file: z.string().min(1), sha256: Sha256 });
const documentId = z.string().regex(/^[0-9]+$/u);
const manifestSchema = z.strictObject({
  profile: pinned,
  rule: z.custom<CaseRule>(value => typeof value === 'string' && workflow.parameters.find(p => p.name === 'case_rule')?.schema.enum?.includes(value) === true),
  documents: z.array(pinned.extend({
    document_id: documentId,
    selectors: z.union([z.literal('all'), z.array(z.string().min(1)).min(1)]),
  })).min(1),
  reserved_ids: z.array(z.string().min(1)).optional(),
  prior_receipts: z.array(pinned).optional(),
});
type Manifest = z.infer<typeof manifestSchema>;
type Document = Manifest['documents'][number];
const receiptSchema = 'numbered-mindmap-copies@1';
const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
function check(value: unknown): asserts value {
  if (!value) throw new Error();
}

function read(path: string, expected?: string): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    check(fstatSync(fd).isFile());
    const bytes = readFileSync(fd);
    check(expected === undefined || digest(bytes) === expected);
    return bytes;
  } finally { closeSync(fd); }
}

// Stable over source revisions and traversal order. All arithmetic after the hash is integral.
export function replacementId(document: string, selector: string): string {
  const seed = digest(JSON.stringify([document, selector]));
  return String(10n ** 19n + BigInt('0x' + seed) % (9n * 10n ** 19n));
}

function profilePattern(bytes: Uint8Array): string {
  const profile = parseStrictJson(decode(bytes));
  check(isRecord(profile) && profile.schema === 'runtime-profile@1' && isRecord(profile.workbook));
  const pattern = profile.workbook.autoid_pattern;
  check(typeof pattern === 'string' && pattern.length <= 200 && pattern.startsWith('^') && pattern.endsWith('$'));
  return pattern;
}

function counts() {
  return { documents: 0, copies: 0, cases: 0, same_title: 0, outside_rule: 0, unselected: 0,
    unresolved_selectors: 0, excluded: 0, unstable_node: 0, ambiguous_node: 0,
    existing: 0, malformed: 0, duplicate_autoid: 0, incompatible_pattern: 0,
    conflicts: 0, ineligible: 0, added: 0, untouched: 0, unclassified: 0 };
}
type Counts = ReturnType<typeof counts>;
type Addition = { selector: string; autoid: string; node: number };

function frequencies(values: string[]) {
  const map = new Map<string, number>();
  for (const value of values) map.set(value, (map.get(value) ?? 0) + 1);
  return map;
}

// Preserve number tokens verbatim, including decimals and large integers in unrelated metadata.
// Reject ambiguous numeric identifiers and author markers rather than classifying a rounded value.
function sourceView(bytes: Uint8Array) {
  const parsed = parseStrictJson(decode(bytes));
  const double = typeof parsed === 'string';
  const text = double ? parsed : decode(bytes);
  if (double) parseStrictJson(text);
  const exact: unknown = JSON.parse(text, (key: string, value: unknown, context?: { source?: string }) => {
    if (typeof value !== 'number') return value;
    const token = context?.source;
    check(typeof token === 'string' && Number.isFinite(value));
    if (['id', 'autoid', 'priority', 'auto'].includes(key)) check(Number.isSafeInteger(value) && String(value) === token);
    return (JSON as JSON & { rawJSON(value: string): unknown }).rawJSON(token);
  });
  check(isRecord(exact) && isRecord(exact.root));
  const nodes: Record<string, unknown>[] = [];
  const stack: unknown[] = [exact.root];
  while (stack.length) {
    const node = stack.pop();
    check(isRecord(node));
    nodes.push(node);
    if (Array.isArray(node.children)) for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
  }
  return { nodes, serialize: () => {
    const inner = JSON.stringify(exact);
    return double ? JSON.stringify(inner) : inner;
  } };
}

function parse(bytes: Uint8Array): KityMinderModel {
  const { model } = kityminderParser.parse(bytes, {});
  check(!model.nulRemoved && !model.surrogatesReplaced);
  return model;
}

function inspect(document: Document, bytes: Uint8Array, rule: CaseRule, pattern: string) {
  const model = parse(bytes), view = sourceView(bytes);
  check(view.nodes.length === model.nodes.length);
  const report = readMindmapCases({ model, sha256: document.sha256, rule, autoid_pattern: pattern });
  const selectors = frequencies(model.nodes.map(n => n.selector));
  const duplicatedIds = new Set(model.duplicateIds);
  const selected = document.selectors === 'all' ? null : frequencies(document.selectors);
  const candidates = report.structure.cases;
  const titles = frequencies(candidates.map(c => model.nodes[c.node].text).filter(Boolean));
  const included = new Map(report.cases.map(c => [c.node, c]));
  const duplicates = new Set(report.duplicate_autoids);
  const stats = counts();
  stats.documents = 1;
  stats.cases = candidates.length;
  stats.unclassified = report.problems.filter(p => p.code === 'leaf_unclassified').length;
  const proposed: Addition[] = [];
  const numbered = new Set<string>();
  for (const node of model.nodes) {
    const id = node.data.autoid;
    if (typeof id === 'string' || typeof id === 'number') numbered.add(String(id));
  }
  const allowed = new RegExp(pattern, 'u');
  for (const candidate of candidates) {
    const { node, selector } = candidate, original = model.nodes[node], c = included.get(node);
    if ((titles.get(original.text) ?? 0) > 1) stats.same_title++;
    const requested = selected?.get(selector);
    selected?.delete(selector);
    if (!c) stats.outside_rule++;
    else if (selected && !requested) stats.unselected++;
    else if (c.excluded.length) stats.excluded++;
    else if (c.duplicate_node_id || (original.id !== null && duplicatedIds.has(original.id)) || selectors.get(selector) !== 1 || (requested ?? 1) > 1) stats.ambiguous_node++;
    else if (!original.id?.trim() || !selector.startsWith('n/')) stats.unstable_node++;
    else if (Object.hasOwn(original.data, 'autoid')) {
      if (c.autoid && duplicates.has(c.autoid)) stats.duplicate_autoid++;
      else if (c.unnumbered || c.malformed_autoid) stats.malformed++;
      else stats.existing++;
    } else {
      const autoid = replacementId(document.document_id, selector);
      if (!allowed.test(autoid)) stats.incompatible_pattern++;
      else proposed.push({ node, selector, autoid });
    }
  }
  stats.unresolved_selectors = selected?.size ?? 0;
  return { document, view, numbered, proposed, stats };
}

function makeCopy(plan: ReturnType<typeof inspect>, occupied: Set<string>, generated: Map<string, number>, rule: CaseRule, pattern: string) {
  const { view, proposed, stats } = plan;
  const before = view.serialize();
  const pending = proposed.filter(({ autoid }) => {
    if (!occupied.has(digest(autoid)) && generated.get(autoid) === 1) return true;
    stats.conflicts++;
    return false;
  });
  const data = (at: number) => {
    const value = view.nodes[at].data;
    check(isRecord(value));
    return value;
  };
  for (const { node, autoid } of pending) {
    check(!Object.hasOwn(data(node), 'autoid'));
    data(node).autoid = autoid;
  }
  const eligible = (bytes: Uint8Array) => {
    const model = parse(bytes);
    const report = readMindmapCases({ model, sha256: digest(bytes), rule, autoid_pattern: pattern });
    const byNode = new Map(report.cases.map(c => [c.node, c]));
    return (a: Addition) => {
      const c = byNode.get(a.node);
      return c?.eligible && !c.excluded.length && !c.malformed_autoid && c.selector === a.selector && c.autoid === a.autoid;
    };
  };
  if (pending.length) {
    const ok = eligible(Buffer.from(view.serialize()));
    for (const a of pending) if (!ok(a)) { delete data(a.node).autoid; stats.ineligible++; }
  }
  const added = pending.filter(a => data(a.node).autoid === a.autoid);
  stats.added = added.length;
  stats.untouched = stats.cases - stats.added;
  if (!added.length) return null;
  const bytes = Buffer.from(view.serialize());
  check(added.every(eligible(bytes)));
  const back = sourceView(bytes);
  for (const a of added) {
    const copied = back.nodes[a.node].data;
    check(isRecord(copied) && copied.autoid === a.autoid);
    delete copied.autoid;
  }
  check(back.serialize() === before);
  stats.copies = 1;
  return { bytes, mappings: added.map(({ selector, autoid }) => ({ selector, autoid })) };
}

const prior = z.object({
  schema: z.literal(receiptSchema),
  documents: z.array(z.object({
    document_id: documentId, source_sha256: Sha256, copy_sha256: Sha256.nullable(),
    original_id_digests: z.array(Sha256), mappings: z.array(z.strictObject({ selector: z.string(), autoid: z.string() })),
  })),
});

export function numberCopies(manifestPath: string, output: string) {
  const path = resolve(manifestPath), base = dirname(path), raw = read(path);
  const manifest = manifestSchema.parse(parseStrictJson(decode(raw)));
  const { rule, documents } = manifest;
  check(new Set(documents.map(d => d.document_id)).size === documents.length);
  const load = (pin: z.infer<typeof pinned>) => read(resolve(base, pin.file), pin.sha256);
  const pattern = profilePattern(load(manifest.profile));
  const occupied = new Set((manifest.reserved_ids ?? []).map(digest));
  for (const pin of manifest.prior_receipts ?? []) {
    const previous = prior.parse(parseStrictJson(decode(load(pin))));
    for (const row of previous.documents) {
      for (const id of row.original_id_digests) occupied.add(id);
      for (const a of row.mappings) {
        check(row.copy_sha256 && replacementId(row.document_id, a.selector) === a.autoid);
        occupied.add(digest(a.autoid));
      }
    }
  }
  const plans = documents.map(doc => inspect(doc, load(doc), rule, pattern));
  for (const plan of plans) for (const id of plan.numbered) occupied.add(digest(id));
  const generated = frequencies(plans.flatMap(plan => plan.proposed.map(a => a.autoid)));
  const totals = counts();
  const outputs = plans.map((plan, index) => {
    const made = makeCopy(plan, occupied, generated, rule, pattern);
    for (const key of Object.keys(totals) as Array<keyof Counts>) totals[key] += plan.stats[key];
    return { bytes: made?.bytes, row: {
      document_id: plan.document.document_id, source_sha256: plan.document.sha256,
      copy_file: made ? `copy-${String(index + 1).padStart(4, '0')}.km.json` : null,
      copy_sha256: made ? digest(made.bytes) : null, original_id_digests: [...plan.numbered].map(digest),
      mappings: made?.mappings ?? [], counts: plan.stats,
    } };
  });
  const manifest_sha256 = digest(raw), profile_sha256 = manifest.profile.sha256;
  const receipt = Buffer.from(JSON.stringify({ schema: receiptSchema, manifest_sha256, profile_sha256, rule,
    documents: outputs.map(out => out.row), counts: totals }, null, 2) + '\n');
  const directory = resolve(output);
  mkdirSync(directory, { mode: 0o700 });
  const save = (name: string, bytes: Uint8Array) => {
    const path = join(directory, name);
    writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' });
    check(read(path).equals(bytes));
  };
  for (const { row, bytes } of outputs) if (row.copy_file && bytes) save(row.copy_file, bytes);
  save('receipt.json', receipt);
  return { counts: totals, manifest_sha256, profile_sha256, receipt_sha256: digest(receipt) };
}

export function run(args: string[]): { code: number; output: string } {
  try {
    const { values } = parseArgs({ args, options: { manifest: { type: 'string' }, out: { type: 'string' } } });
    check(values.manifest && values.out);
    return { code: 0, output: JSON.stringify(numberCopies(values.manifest, values.out)) };
  } catch {
    return { code: 1, output: JSON.stringify({ errors: 1 }) };
  }
}

if (import.meta.main) {
  const answer = run(process.argv.slice(2));
  process.stdout.write(answer.output + '\n');
  process.exitCode = answer.code;
}
