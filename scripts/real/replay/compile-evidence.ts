import { digestOf, sha256Hex } from '../../../hub/records/api.ts';

type Evidence = { log?: string; sessions?: Record<string, string> };
export type ReturnedCase = { case_id: string; result: string | null; log?: string; log_stale?: boolean; sessions?: Record<string, string> };
export type RunnerReport = { ok: boolean; complete: boolean; request_id: string; xlsx_sha256: string; cases: ReturnedCase[] };
type ProjectedCase = { item: string; verdict: string; reported_verdict?: string; evidence?: Evidence };
export type HubReport = { job: string; sha256: string; rows: ProjectedCase[] };

export function sameSet(expected: string[], actual: string[]): boolean {
  const wanted = new Set(expected);
  return wanted.size === expected.length && actual.length === expected.length &&
    new Set(actual).size === expected.length && actual.every(id => wanted.has(id));
}

// A report is linked by the dispatch journal, never by its position in a folder or by a case title.
export function compareExecution(
  binding: { job: string; request: string; workbook: string; items: string[] },
  runner: RunnerReport, hub: HubReport,
) {
  if (!binding.job || !binding.request || !/^[0-9a-f]{64}$/.test(binding.workbook) ||
      hub.job !== binding.job || runner.request_id !== binding.request ||
      runner.xlsx_sha256 !== binding.workbook || hub.sha256 !== binding.workbook)
    throw new Error('作业、请求或工作簿不一致');
  if (!binding.items.length || !sameSet(binding.items, runner.cases.map(c => c.case_id)) ||
      !sameSet(binding.items, hub.rows.map(c => c.item))) throw new Error('原始编号缺失、重复或不属于工作簿');
  const rows = new Map(hub.rows.map(r => [r.item, r]));
  const raw = new Map(runner.cases.map(c => [c.case_id, c]));
  return binding.items.map(item => {
    const source = raw.get(item)!;
    const projected = rows.get(item)!;
    const log = source.log ? 'src:' + sha256Hex(source.log) : null;
    const sessions = Object.entries(source.sessions ?? {}).map(([name, bytes]) => ({
      name_sha256: sha256Hex(name), sha256: sha256Hex(bytes),
      matches: projected.evidence?.sessions?.[name] === undefined ? null : projected.evidence.sessions[name] === 'src:' + sha256Hex(bytes),
    }));
    return {
      item, runner: source.result || null, hub: projected.verdict, reported: projected.reported_verdict ?? null,
      log, log_matches: log && projected.evidence?.log ? projected.evidence.log === log : null, sessions, stale: source.log_stale ?? null,
      evidence_matches: log !== null && projected.evidence?.log === log &&
        sessions.length === Object.keys(projected.evidence?.sessions ?? {}).length && sessions.every(s => s.matches),
      source_sha256: digestOf(source),
    };
  });
}

export type SourceAtom = { id: string; kind: string; reference: string; text: string; start: number; end: number };
export type CitedAtom = { id: string; kind: string; quote_ref: string; text: string; span: number[] };

export function matchSourceAtoms(atoms: SourceAtom[], cited: CitedAtom[]): boolean {
  if (!atoms.length || !sameSet(atoms.map(a => a.id), cited.map(a => a.id))) return false;
  const byId = new Map(cited.map(a => [a.id, a]));
  return atoms.every(a => {
    const c = byId.get(a.id)!;
    return a.kind === c.kind && a.reference === c.quote_ref && a.text === c.text &&
      c.span.length === 2 && a.start === c.span[0] && a.end === c.span[1];
  });
}

/**
 * Whether the checkBlockExpected that was loaded still takes the root of the run as its fourth parameter. The releases up to v0.5.16 do, as
 * (slots, nodes, evidence, root, item); commit 59597df445 (decision 260) took the root out, and the candidate is (slots, nodes, evidence, item, undone?).
 * A compile replay calls a release and the candidate with the same inputs, so the call follows the parameters of the function it loaded. `source` is
 * String(function): Node keeps the parameter names when it strips the types.
 */
export function blockExpectedTakesRoot(source: string): boolean {
  return /^\s*function\s+checkBlockExpected\s*\([^)]*\broot\b/.test(source);
}
