import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectedCatalog as selectTreeCatalog, UNREADABLE_PATH } from './generated/skills/command-tools/command-check/catalog-selection.ts';
import { commandTokens } from './generated/skills/command-tools/command-check/grammar.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { materialBytes } from './source-materials.ts';
import { checkRecomposition } from './recompose-check.ts';
import { shapeIssues } from './record-shape.ts';
import seal from './seal.ts';
import { selectCatalog, subject as recordSubject } from './subject.ts';
import { CallFailure, isRecord, type BothTexts } from './text.ts';
import { isVerdict, labelOf, type Verdict } from './generated/vocabulary.ts';
const ALLOWS_REASON = { none: false, pass: false, inconc: true, fail: false, error: true } as const satisfies Record<Verdict, boolean>;

type Row = { [key: string]: any };

export const PACK_DIR = fileURLToPath(new URL('../', import.meta.url));

const MAX_KNOWLEDGE_BYTES = 512 * 1024 * 1024;

export type KnowledgeNodes = ReadonlyMap<string, Row>;

export async function readKnowledgeNodes(runDir: string, run: Row): Promise<KnowledgeNodes> {
  const file = join(runDir, 'knowledge', 'nodes.jsonl');
  const info = await lstat(file).catch((error: NodeJS.ErrnoException) => (error.code === 'ENOENT' || error.code === 'ENOTDIR' ? null : Promise.reject(error)));
  if (info === null) {
    throw new CallFailure('not_found', `Command tree not found: ${file}; Hub checks adapted commands against the run's locked tree`, 'Re-download full run directory with download-run.ts (including knowledge/nodes.jsonl), then pass it to --run', { path: file });
  }
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new CallFailure('invalid_parameters', `Command tree ${file} is not a regular file`, 'Re-download full run directory with download-run.ts instead of a symlink or directory', { path: file });
  }
  if (info.size > MAX_KNOWLEDGE_BYTES) {
    throw new CallFailure('invalid_parameters', `Command tree ${file} exceeds 512 MiB limit (${info.size} bytes)`, 'Re-download the run command tree; if still over limit, ask maintainer to check run export', { path: file });
  }
  const rows: unknown[] = [];
  try {
    for (const line of (await readFile(file, 'utf8')).split('\n')) if (line !== '') rows.push(JSON.parse(line));
  } catch {
    throw new CallFailure('invalid_parameters', `Command tree ${file} is not valid JSONL`, 'Re-download knowledge/nodes.jsonl for this run', { path: file });
  }
  const [head, ...nodes] = rows;
  if (!isRecord(head) || head.schema !== 'run-knowledge@1' || head.run !== run.run || head.root !== run.root || head.nodes !== nodes.length) {
    const named = isRecord(head) ? `run ${String(head.run)}, root ${String(head.root)}, ${String(head.nodes)} nodes` : 'no header line';
    throw new CallFailure('invalid_parameters', `Command tree ${file} does not match run ${String(run.run)} locked root ${String(run.root)} (header: ${named}; actual: ${nodes.length} lines)`, 'Re-download knowledge/nodes.jsonl for this run without mixing other runs', { path: file });
  }
  return new Map(nodes.filter(isRecord).filter((node) => typeof node.path === 'string').map((node) => [node.path as string, node]));
}

export function selectedCatalog(nodes: KnowledgeNodes, selection: unknown): { entries: Row[] } | { missing: string } {
  return selectTreeCatalog({ root: '', complete: false, nodes }, selection, { allowMissingSignatures: true });
}

const productNamesOf = (run: Row): string[] => {
  for (const claim of Array.isArray(run.target_basis) ? run.target_basis : []) {
    const data = claim?.statement?.data;
    if (data?.field === 'product' && Array.isArray(data.names)) return data.names.filter((name: unknown) => typeof name === 'string');
  }
  return [];
};

export function frozenContext(run: Row): Row {
  return {
    run: run.run,
    predecessor: run.predecessor ?? null,
    ...(run.product_pack_digest ? { product_pack_digest: run.product_pack_digest } : {}),
    ...(run.skills !== undefined ? { skills: run.skills } : {}),
    ...(run.command_policy !== undefined ? { command_policy: run.command_policy } : {}),
    ...(run.feeding_offset ? { feeding_offset: run.feeding_offset } : {}),
    product: run.product ?? null,
    names: productNamesOf(run),
    line: run.version ?? null,
    build: run.build ?? null,
    root: run.root ?? null,
    parameters: run.parameters,
    groups: run.groups ?? [],
    ...(run.builds !== undefined ? { builds: run.builds } : {}),
  };
}

interface FrozenSourceEvidence {
  reference: string;
  resolved: true;
  source: string;
  role: 'expected';
  text: string;
}

/** Read only the explicitly bound, textual evidence sources. An absent or unverified source remains unknown. */
export async function readFrozenEvidence(directory: string, bindings: ReadonlyMap<string, string>): Promise<ReadonlyMap<string, FrozenSourceEvidence>> {
  const evidence = new Map<string, FrozenSourceEvidence>();
  if (bindings.size === 0) return evidence;
  let manifest: unknown;
  try { manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await materialBytes(directory, 'sources.json'))); }
  catch { return evidence; }
  if (!Array.isArray(manifest)) return evidence;
  for (const [reference, mediaType] of bindings) {
    const digest = /^src:([a-f0-9]{64})$/.exec(reference)?.[1];
    if (digest === undefined) continue;
    const candidates = manifest.filter(row => isRecord(row) && row.reference === reference && row.slot === 'evidence' &&
      row.role === 'expected' && row.media_type === mediaType);
    // Use the file pointer supplied by the downloader, but the digest from the frozen run, never the manifest's own claim.
    if (!candidates.length || candidates.some(row => typeof row.file !== 'string' || row.withheld !== undefined ||
      (row.sha256 !== undefined && row.sha256 !== digest))) continue;
    const paths = new Set<string>(candidates.map(row => row.file));
    if (paths.size !== 1) continue;
    const charset = /;\s*charset\s*=\s*"?([^;"]+)"?/i.exec(mediaType)?.[1]?.trim().toLowerCase();
    if (charset !== undefined && charset !== 'utf-8' && charset !== 'utf8') continue;
    try {
      const bytes = await materialBytes(directory, paths.values().next().value!);
      if (sha256(bytes) !== digest) continue;
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (text.includes('\u0000')) continue;
      evidence.set(reference, { reference, resolved: true, source: digest, role: 'expected', text });
    } catch { }
  }
  return evidence;
}

/** The text behind a reference of the locked tree, as the Hub reads it: the statement of an entry, or those of a node. Null where the tree, which was read whole, has no such place. */
function treeText(nodes: KnowledgeNodes | undefined, reference: string): string | null | undefined {
  const path = /^tree:[a-f0-9]{64}(\/[^@]*)/.exec(reference)?.[1], node = path === undefined ? undefined : nodes?.get(path);
  const entries: Row[] = node === undefined || !Array.isArray(node.entries) ? [] : node.reference === reference ? node.entries : node.entries.filter((entry: Row) => entry.reference === reference);
  if (nodes !== undefined && node?.reference !== reference && !entries.length) return null;
  const statements = entries.flatMap((entry) => (typeof entry.statement === 'string' ? [entry.statement] : []));
  return statements.length ? statements.join('\n\n') : undefined;
}

export function frozenEvidence(item: Row, slots: Row, boundEvidence?: ReadonlyMap<string, FrozenSourceEvidence>, nodes?: KnowledgeNodes): Row[] {
  const parts = new Map<string, Array<{ start: number; text: string }>>();
  for (const atom of Array.isArray(item.fields?.atoms) ? item.fields.atoms : []) {
    if (typeof atom?.reference !== 'string' || typeof atom.text !== 'string') continue;
    parts.set(atom.reference, [...(parts.get(atom.reference) ?? []), { start: Number(atom.start) || 0, text: atom.text }]);
  }
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (const claim of Array.isArray(slots.record) ? slots.record : []) {
    for (const quote of Array.isArray(claim?.quotes) ? claim.quotes : []) {
      const found = parts.get(quote?.reference);
      if (!found || seen.has(quote.reference)) continue;
      seen.add(quote.reference);
      rows.push({ reference: quote.reference, resolved: true, source: null, role: 'subject', text: found.sort((a, b) => a.start - b.start).map((part) => part.text).join('') });
    }
    for (const reference of Array.isArray(claim?.grounds) ? claim.grounds : []) {
      const text = typeof reference === 'string' && reference.startsWith('tree:') ? treeText(nodes, reference) : undefined;
      const source = text === undefined ? boundEvidence?.get(reference) : { reference, resolved: text !== null, source: null, role: 'expected', text };
      if (source && !seen.has(reference)) {
        seen.add(reference);
        rows.push(source);
      }
    }
  }
  return rows;
}

const OUTCOME_KEYS = ['missing', 'exit', 'verdict', 'code', 'statement', 'grounds', 'tier', 'reason', 'item', 'pointer', 'data', 'judgment_sources'];
const outcomeShape = (value: unknown): boolean =>
  isRecord(value) && Object.keys(value).every((key) => OUTCOME_KEYS.includes(key))
  && isVerdict(value.verdict) && value.verdict !== 'none'
  && typeof value.statement === 'string' && value.statement.length > 0 && Array.isArray(value.grounds) && typeof value.tier === 'string'
  && (value.code === undefined || (typeof value.code === 'string' && value.code.length > 0))
  && (value.verdict !== 'inconc' || (value.missing !== undefined && value.reason !== undefined))
  && (value.verdict !== 'error' || value.reason !== undefined);

/** message: the words of the Hub for the same fault, which a test compares; english: what the recomposer is told. */
function outputProblem(outcomes: Row[], pack: string): BothTexts | undefined {
  for (const [index, outcome] of outcomes.entries()) {
    const at = `第 ${index + 1} 项`, where = `the outcome ${index + 1}`;
    if (outcome.verdict === 'fail' && outcome.code === undefined) return { message: `${at}是${labelOf('verdict', 'fail')}却没有码`, english: `${where} is a fail without a code` };
    if (outcome.verdict !== 'fail' && outcome.code !== undefined) return { message: `${at}不是${labelOf('verdict', 'fail')}却带了码 ${outcome.code}`, english: `${where} is no fail and has the code ${outcome.code}` };
    if (outcome.verdict === 'inconc' && (typeof outcome.missing !== 'string' || !outcome.missing.trim())) return { message: `${at}是未知却没有顶层 missing`, english: `${where} is an inconc without missing` };
    if (isVerdict(outcome.verdict) && !ALLOWS_REASON[outcome.verdict] && outcome.reason !== undefined) return { message: `${at}不是未知或出错却带了原因 ${outcome.reason}`, english: `${where} is neither an inconc nor an error and has the reason ${outcome.reason}` };
    if (outcome.code !== undefined) {
      if (outcome.code.startsWith('core.')) return { message: `${at}的码 ${outcome.code} 属于核心解释器或协议，包内函数不能给出`, english: `${where} has the code ${outcome.code} of the core, which a function of a pack does not give` };
      if (!outcome.code.startsWith(`${pack}.`) || outcome.code.length <= pack.length + 1) return { message: `${at}的码 ${outcome.code} 不在包命名空间 ${pack}. 下`, english: `${where} has the code ${outcome.code}, which is not in the namespace ${pack}. of the pack` };
    }
  }
  return undefined;
}

export function hubOutcomes(name: string, output: unknown, pack: string): Row[] {
  const refused = (detail: string, english: string): Row[] => [{ verdict: 'error', reason: 'check_error', missing: detail, statement: detail, grounds: [], tier: 'blocking', data: { english: `the function ${name} of the pack ${english}` } }];
  if (!Array.isArray(output) || output.length > 10_000 || !output.every(outcomeShape)) return refused(`包内函数 ${name} 的输出不是 check-outcome@1 数组`, 'gave no list of check-outcome@1');
  const problem = outputProblem(output, pack);
  if (problem !== undefined) return refused(`包内函数 ${name} 的输出无效：${problem.message}`, `gave an invalid output: ${problem.english}`);
  if (output.length === 0) return refused(`包内函数 ${name} 没有给出结果`, 'gave no outcome');
  return output;
}

export interface CheckedOutcome {
  check: string;
  item: string | null;
  outcome: Row;
}

export interface LocalChecksResult {
  checks: string[];
  structure: string[];
  not_run: Array<{ check: string; why: string }>;
  outcomes: CheckedOutcome[];
}

export interface LocalChecksInput {
  run: Row;
  nodes: KnowledgeNodes;
  boundEvidence?: ReadonlyMap<string, FrozenSourceEvidence>;
  items: ReadonlyArray<{ item: string; slots: Row }>;
  complete: true | string;
  packDir?: string;
}

const subjectItem = (item: Row): Row => ({ id: item.id, label: item.label, location: item.location, fields: item.fields });
const LITE_FIELD: ReadonlyArray<readonly [string, string]> = [
  ['/expected_results/method', 'method'],
  ['/expected_results/slots', 'slots'],
  ['/preconditions', 'preconditions'],
  ['/branch_conditions', 'branch_conditions'],
  ['/traceability/candidates', 'candidates'],
  ['/test_inputs/actions', 'adapted'],
  ['/open_issues', 'open_issues'],
];
const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const WIRED: Readonly<Record<string, (input: any) => unknown>> = {
  'functions/recompose-check.ts#checkRecomposition': checkRecomposition,
  'functions/subject.ts#subject': recordSubject,
  'functions/subject.ts#selectCatalog': selectCatalog,
  'functions/seal.ts#default': seal,
};
const wiredFunction = (target: { module: string; export?: string }): ((input: any) => unknown) | undefined => WIRED[`${target.module}#${target.export ?? 'default'}`];
const named = (target: { module: string; export?: string }): string => `${target.module}#${target.export ?? 'default'}`;

async function call(target: { module: string; export?: string }, input: unknown): Promise<unknown> {
  const run = wiredFunction(target);
  if (run === undefined) throw new TypeError(`${named(target)} is not wired into local checks`);
  return await run(wire(input));
}

const unwired = (check: Row): string[] => [check.function, check.subject, check.catalog_select].filter((target) => target !== undefined && wiredFunction(target) === undefined).map(named);

export async function runLocalChecks(input: LocalChecksInput): Promise<LocalChecksResult> {
  const packDir = input.packDir ?? PACK_DIR;
  const declared: Row[] = JSON.parse(await readFile(join(packDir, 'checks.json'), 'utf8')).checks;
  const requirements: Row[] = JSON.parse(await readFile(join(packDir, 'requirements.json'), 'utf8')).requirements;
  const pack: string = JSON.parse(await readFile(join(packDir, 'pack.json'), 'utf8')).id;
  const context = frozenContext(input.run);
  const frozen = new Map<string, Row>((input.run.items as Row[]).map((item) => [item.id, item]));
  const result: LocalChecksResult = { checks: [], structure: [], not_run: [], outcomes: [] };
  const checkInput = (check: Row, subject: unknown, catalog?: Row[]): Row => ({
    check: check.id,
    table: null,
    subject,
    context: { run: input.run.run, requirement: requirements.find((row) => Array.isArray(row.checks) && row.checks.includes(check.id))?.key, pack, sets: {} },
    sources: {},
    unread_sources: [],
    ...(catalog !== undefined ? { catalog } : {}),
  });
    const guarded = async (check: Row, run: () => Promise<unknown>): Promise<Row[]> => {
    try {
      return hubOutcomes(check.id, await run(), pack);
    } catch (error) {
      const own = error instanceof TypeError || error instanceof RangeError;
      const detail = own ? `Pack function ${check.id} failed to run: ${error.message}` : `Pack function ${check.id} failed to run (internal error)`;
      return [{ verdict: 'error', reason: 'check_error', missing: detail, statement: detail, grounds: [], tier: 'blocking' }];
    }
  };

  const declaredSlots: Row = JSON.parse(await readFile(join(packDir, 'slots.schema.json'), 'utf8')).item ?? {};
  const refused = new Set<string>();
  for (const [key, declaration] of Object.entries(declaredSlots)) {
    if (!isRecord(declaration) || declaration.data === undefined) continue;
    result.structure.push(`slots.schema.json data shape for ${key}`);
    for (const entry of input.items) {
      for (const [index, claim] of (Array.isArray(entry.slots[key]) ? entry.slots[key] : []).entries()) {
        for (const issue of shapeIssues(declaration.data, claim?.data ?? {})) {
          refused.add(entry.item);
          const field = LITE_FIELD.find(([prefix]) => issue.pointer === prefix || issue.pointer.startsWith(prefix + '/'));
          const where = field ? `${field[1]} (${issue.pointer})` : issue.pointer === '' ? 'record' : issue.pointer;
          const statement = `${where}: ${issue.found}; expected ${issue.expected}. Fix and re-check`;
          result.outcomes.push({ check: 'slots', item: entry.item, outcome: { verdict: 'fail', code: 'SUBMISSION_SCHEMA_VIOLATION', statement, grounds: [], tier: 'blocking', pointer: `/slots/${key}/${index}/data${issue.pointer}`, data: { found: issue.found, expected_shape: issue.expected } } });
        }
      }
    }
  }
  const checked = input.items.filter((entry) => !refused.has(entry.item));

  for (const check of declared) {
    if (check.function === undefined) {
      result.not_run.push({ check: check.id, why: `Core interpreter ${check.interpreter} runs on Hub only (verifies verbatim quotes); local record check verifies source_atoms match frozen sentences` });
      continue;
    }
    const missing = unwired(check);
    if (missing.length > 0) {
      result.not_run.push({ check: check.id, why: `Uses ${missing.join(', ')} not wired into functions/local-checks.ts; cannot run locally` });
      continue;
    }
    if (check.applies === 'item') {
      if (check.catalog !== undefined && check.catalog_select === undefined) {
        result.not_run.push({ check: check.id, why: 'Reads full catalog instead of per-item selection; local command tree lacks Hub full-catalog view' });
        continue;
      }
      for (const entry of checked) {
        const item = frozen.get(entry.item);
        if (item === undefined) continue;
        const raw = { applies: 'item', item: subjectItem(item), slots: entry.slots, evidence: frozenEvidence(item, entry.slots, input.boundEvidence, input.nodes), context };
        let built: Row = raw;
        let catalog: Row[] | undefined, unread: string | undefined;
        if (check.catalog !== undefined) {
          let selected: ReturnType<typeof selectedCatalog>;
          try {
            selected = selectedCatalog(input.nodes, await call(check.catalog_select, raw));
          } catch {
            selected = { missing: UNREADABLE_PATH };
          }
          catalog = 'entries' in selected ? selected.entries : [];
          unread = 'missing' in selected ? selected.missing : undefined;
          built = { ...raw, catalog, catalog_complete: 'entries' in selected, ...(unread === undefined ? {} : { catalog_missing: unread }) };
        }
        const outcomes = await guarded(check, async () => {
          const subject = check.subject !== undefined ? await call(check.subject, built) : { item: item.id, label: item.label, location: item.location, fields: item.fields, slots: entry.slots, evidence: raw.evidence };
          // Why the tree was not read: the selection of the Hub says it to people, in Chinese, and the one made here to the recomposer, in English.
          if (unread !== undefined && isRecord(subject) && isRecord(subject.catalog)) subject.catalog.missing_english = unread;
          return await call(check.function, checkInput(check, subject, catalog));
        });
        for (const outcome of outcomes) result.outcomes.push({ check: check.id, item: entry.item, outcome });
      }
      result.checks.push(check.id);
    } else if (check.applies === 'run') {
      if (input.complete !== true || refused.size > 0) {
        result.not_run.push({ check: check.id, why: input.complete !== true ? input.complete : 'Records failed workflow schema check; skipped batch closure check' });
        continue;
      }
      const targets = requirements.filter((row) => Array.isArray(row.checks) && row.checks.includes(check.id));
      if (targets.some((row) => row.target === 'item')) {
        result.not_run.push({ check: check.id, why: 'Run-level check targeting item requirements; local runner only runs batch-target run checks' });
        continue;
      }
      const bySlots = new Map(input.items.map((entry) => [entry.item, entry.slots]));
      const outcomes = await guarded(check, async () => {
        const subject = check.subject !== undefined
          ? await call(check.subject, { applies: 'run', items: (input.run.items as Row[]).map(subjectItem), context })
          : { items: (input.run.items as Row[]).map((item) => ({ ...subjectItem(item), ...(bySlots.has(item.id) ? { slots: bySlots.get(item.id) } : {}) })), cross_item: [] };
        return await call(check.function, checkInput(check, subject));
      });
      for (const outcome of outcomes) result.outcomes.push({ check: check.id, item: typeof outcome.item === 'string' ? outcome.item : null, outcome });
      result.checks.push(check.id);
    } else {
      result.not_run.push({ check: check.id, why: `Unknown check scope: ${String(check.applies)}` });
    }
  }
  return result;
}
