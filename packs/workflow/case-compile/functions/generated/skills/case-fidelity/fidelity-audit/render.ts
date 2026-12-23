import { createHash } from 'node:crypto';
import { ADAPTATION_RULE, EXEMPTION_RULE, howShown, isRecord, literalLengths, rangeOf, type AuthorStep, type FidelityState } from './core.ts';

export const FIDELITY_MAX_EST_TOKENS = 2_400;
const CJK_PATTERN = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/gu;
const LONG_LITERAL_CHARS = 32;
const LITERAL_TABLE_TAG = '[Long literal legend]';
const LITERAL_TABLE_NOTE = 'Each placeholder below stands for the exact long literal shown once here:';

export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cjk = text.match(CJK_PATTERN)?.length ?? 0;
  return Math.ceil(cjk + (text.length - cjk) / 3.5);
}

export interface PartitionedFidelityBlocks {
  negativeCase: null;
  exemptedIndices: Set<number>;
  cleanupIndices: Set<number>;
  candidateBlocks: Array<Record<string, unknown>>;
  allBlocks: Array<Record<string, unknown>>;
  exemptSummaryLines: string[];
}

export interface LiteralSubstitution { name: string; length: number; labels?: number[]; occurrences: number; sha256_12: string }
export interface RenderedFidelityState {
  state: string; truncated: boolean; overBudget: boolean; estTokensBefore: number; estTokensAfter: number;
  estTokensPlain: number; substitutions: LiteralSubstitution[]; reducedEstTokens: number | null;
  parts: { currentStep: number; commandBlocks: number; exemptions: number } | null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const nonEmpty = (xs: unknown): string[] => (Array.isArray(xs) ? xs.filter((c): c is string => typeof c === 'string' && c.trim().length > 0) : []);

export const blockCommandLines = (block: Record<string, unknown>): string[] =>
  Array.isArray(block.cmds) ? nonEmpty(block.cmds) : isRecord(block.call) ? nonEmpty(block.call.args) : [];

export const blockHost = (block: Record<string, unknown>): string =>
  typeof block.host === 'string' && block.host ? block.host : isRecord(block.call) && typeof block.call.object === 'string' ? block.call.object : '';

export function blockAsserts(block: Record<string, unknown>): string[] {
  if (Array.isArray(block.asserts)) return nonEmpty(block.asserts);
  const out: string[] = [];
  if (typeof block.literal === 'string' && block.literal.trim()) out.push(block.literal.trim());
  for (const a of Array.isArray(block.assertions) ? block.assertions : []) {
    if (!isRecord(a)) continue;
    if (typeof a.literal === 'string' && a.literal.trim()) out.push(`${rangeOf(a).min === undefined ? '' : `${howShown(a)}: `}${a.literal.trim()}`);
    else if (isRecord(a.quote) && typeof a.quote.text === 'string' && a.quote.text.trim()) out.push(a.quote.text.trim());
  }
  if (isRecord(block.quote) && typeof block.quote.text === 'string' && block.quote.text.trim()) out.push(block.quote.text.trim());
  return out;
}

export const partitionFidelityBlocks = (brief: Pick<FidelityState, 'blocks'>): PartitionedFidelityBlocks => ({
  negativeCase: null, exemptedIndices: new Set(), cleanupIndices: new Set(), candidateBlocks: brief.blocks, allBlocks: brief.blocks, exemptSummaryLines: [],
});

export function formatBlockForFidelity(block: Record<string, unknown>): string {
  const index = typeof block.index === 'number' ? block.index : '?', kind = str(block.kind) || 'STEP', host = blockHost(block) || 'device';
  const tags = [kind, `host=${host}`, ...(block.cleanup === true ? ['cleanup=true'] : []), ...(typeof block.save_as === 'string' && block.save_as ? [`save_as=${block.save_as}`] : []), ...(typeof block.input_register === 'string' && block.input_register ? [`input=${block.input_register}`] : [])];
  if (isRecord(block.call) && typeof block.call.method === 'string') tags.push(`method=${block.call.method}`);
  for (const field of ['id', 'execution_context', 'register', 'from', 'table', 'column', 'select']) {
    if (block[field] !== undefined) tags.push(`${field}=${JSON.stringify(block[field])}`);
  }
  const lines = [`block[${index}] (${tags.join(', ')})`, ...blockCommandLines(block).map((c) => `  ${c}`)];
  const kw = isRecord(block.keywords) ? block.keywords : isRecord(block.call) && isRecord(block.call.keywords) ? block.call.keywords : null;
  if (kw && Object.keys(kw).length > 0) lines.push(`  keywords: ${JSON.stringify(kw)}`);
  for (const a of blockAsserts(block)) lines.push(`  assert: ${a}`);
  const refs = Array.isArray(block.author_step_refs) ? block.author_step_refs.filter((v): v is string => typeof v === 'string' && v.length > 0) : [];
  if (refs.length) lines.push(`  author_step_refs: ${refs.join(' ')}`);
  return lines.join('\n');
}

/** Facts already on the brief: a record binding, a plan rebinding, and an applied replacement. Empty when there are none. */
export function bindingLines(brief: FidelityState): string {
  if (!brief.rebindings.length && !brief.replacements.length) return '';
  const lines = ['[Address bindings]'];
  const fields = ['slot', 'kind', 'seat', 'address_family', 'original_literal', 'from', 'to', 'source_of_value'];
  for (const row of brief.rebindings) {
    if (!isRecord(row)) continue;
    const shown = fields.flatMap((key) => (typeof row[key] === 'string' && row[key] ? [`${key}=${row[key]}`] : []));
    if (shown.length) lines.push(shown.join(' '));
  }
  for (const row of brief.replacements) {
    if (isRecord(row) && typeof row.case === 'string' && typeof row.bed === 'string') lines.push(`replacement case=${row.case} bed=${row.bed}`);
  }
  return lines.length > 1 ? lines.join('\n') : '';
}

export function shortenRepeatedLiterals(segments: readonly string[]): { segments: string[]; legend: string; substitutions: LiteralSubstitution[] } {
  const piece = /^(["']*)([^]*?)(["']*)$/u, split = segments.map((s) => s.split(/(\s+)/u));
  const seen = new Map<string, number>(), order: string[] = [];
  for (const parts of split) {
    for (const part of parts) {
      const core = piece.exec(part)![2]!;
      if (/^\s*$/u.test(part) || [...core].length < LONG_LITERAL_CHARS) continue;
      if (!seen.has(core)) order.push(core);
      seen.set(core, (seen.get(core) ?? 0) + 1);
    }
  }
  const chosen = new Map<string, { name: string; line: string; count: number; facts: ReturnType<typeof literalLengths>[number] }>();
  let next = 1;
  for (const literal of order) {
    const count = seen.get(literal)!;
    if (count < 2) continue;
    while (segments.some((s) => s.includes(`«L${next}»`))) next += 1;
    const name = `«L${next}»`, [facts] = literalLengths([literal]);
    const line = `${name} = ${literal} (${facts!.length} chars${facts!.labels ? `; labels ${facts!.labels.join(', ')}` : ''})`;
    if (estimateTokens(literal) * count <= estimateTokens(name) * count + estimateTokens(line)) continue;
    chosen.set(literal, { name, line, count, facts: facts! });
    next += 1;
  }
  if (!chosen.size) return { segments: [...segments], legend: '', substitutions: [] };
  const replaced = split.map((parts) => parts.map((p) => { const [, open, core, close] = piece.exec(p)!, hit = chosen.get(core!); return hit ? `${open}${hit.name}${close}` : p; }).join(''));
  return {
    segments: replaced,
    legend: [LITERAL_TABLE_TAG, LITERAL_TABLE_NOTE, ...[...chosen.values()].map((c) => c.line)].join('\n'),
    substitutions: [...chosen.entries()].map(([literal, c]) => ({
      name: c.name, length: c.facts.length, ...(c.facts.labels ? { labels: c.facts.labels } : {}), occurrences: c.count, sha256_12: createHash('sha256').update(literal).digest('hex').slice(0, 12),
    })),
  };
}

export function renderFidelityStepState(brief: FidelityState, stepIndex: number, partitioned: PartitionedFidelityBlocks, maxEstTokens = FIDELITY_MAX_EST_TOKENS): RenderedFidelityState {
  const cur = brief.author_steps[stepIndex]!, priorSteps = brief.author_steps.slice(0, stepIndex), headerSec = brief.intent.trim() ? `[Case intent]\n${brief.intent.trim()}` : '';
  const curLines = [`[Current author step ${cur.n}]`, cur.text];
  if (cur.author_text && cur.author_text !== cur.text) curLines.push(`Original author wording: ${cur.author_text}`);
  if (cur.adapted_commands?.length) curLines.push(`Adapted commands: ${cur.adapted_commands.join(' ; ')}`);
  if (brief.expectations.length) curLines.push(`Expectations: ${brief.expectations.map((e) => `${e.expectation_id}:${e.text}`).join(' | ')}`);
  const currentSec = curLines.join('\n'), bindingSec = bindingLines(brief), blockHead = `[Candidate command blocks]\n${partitioned.candidateBlocks.map(formatBlockForFidelity).join('\n')}`;
  const exemptionSec = [`[Precondition exemption rule]\n${EXEMPTION_RULE}`, ADAPTATION_RULE,
    `[mechanical.exemptions raw grounds; verify relevance and negative-case constraints]\n${JSON.stringify(brief.exemptions)}`,
    ...(brief.unmet.length ? [`[mechanical.unmet]\n${JSON.stringify(brief.unmet)}`] : []),
  ].join('\n\n');
  const join = (xs: readonly string[]) => xs.filter((p) => p.length > 0).join('\n\n');
  const rungs: Array<{ header: string; prior: string }> = [
    { header: headerSec, prior: priorSteps.length ? `[Prior steps]\n${priorSteps.map((s) => `${s.n}. ${s.text}`).join('\n')}` : '' },
    ...Array.from({ length: Math.max(0, priorSteps.length - 1) }, (_, idx) => ({
      header: headerSec,
      prior: `[Prior steps]\n(${idx + 1} earlier steps omitted)\n${priorSteps.slice(idx + 1).map((s) => `${s.n}. ${s.text}`).join('\n')}`,
    })),
    { header: headerSec, prior: '' },
  ];
  const plainText = (r: { header: string; prior: string }) => join([r.header, r.prior, currentSec, bindingSec, `${blockHead}\n\n${exemptionSec}`]);
  const reducedText = (r: { header: string; prior: string }) => {
    const out = shortenRepeatedLiterals([r.header, r.prior, currentSec, bindingSec, blockHead]);
    return { text: join([out.segments[0]!, out.segments[1]!, out.segments[2]!, out.segments[3]!, out.legend, `${out.segments[4]!}\n\n${exemptionSec}`]), substitutions: out.substitutions };
  };
  const estTokensBefore = estimateTokens(plainText(rungs[0]!));
  for (const [i, rung] of rungs.entries()) {
    const state = plainText(rung), est = estimateTokens(state);
    if (est <= maxEstTokens) return { state, truncated: i > 0, overBudget: false, estTokensBefore, estTokensAfter: est, estTokensPlain: est, substitutions: [], reducedEstTokens: null, parts: null };
  }
  const minimalPlain = plainText(rungs.at(-1)!), estTokensPlain = estimateTokens(minimalPlain);
  for (const [i, rung] of rungs.entries()) {
    const { text, substitutions } = reducedText(rung);
    if (!substitutions.length) break;
    const est = estimateTokens(text);
    if (est <= maxEstTokens) return { state: text, truncated: i > 0, overBudget: false, estTokensBefore, estTokensAfter: est, estTokensPlain, substitutions, reducedEstTokens: null, parts: null };
  }
  const reduced = reducedText(rungs.at(-1)!);
  return {
    state: minimalPlain, truncated: true, overBudget: true, estTokensBefore, estTokensAfter: estTokensPlain, estTokensPlain, substitutions: [],
    reducedEstTokens: reduced.substitutions.length ? estimateTokens(reduced.text) : null,
    parts: { currentStep: estimateTokens(currentSec), commandBlocks: estimateTokens(blockHead), exemptions: estimateTokens(exemptionSec) },
  };
}
