// Locate exact node-text quotations in original bytes. Hub checks case ownership on submission.
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { originalQuoteLocator, type QuoteNode } from './raw-spans.ts';

type Candidate = { item: string; selector: string; text: string };
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

export function locateCandidates(raw: string, parsed: unknown, candidates: readonly Candidate[]) {
  if (!isRecord(parsed) || parsed.parser !== 'kityminder@1' || typeof parsed.source_sha256 !== 'string' || !isRecord(parsed.model) || !Array.isArray(parsed.model.nodes)) throw new Error('Expected a parsed kityminder@1 model from mindmap-format');
  if (parsed.model.nulRemoved !== 0 || (typeof parsed.model.surrogatesReplaced === 'number' && parsed.model.surrogatesReplaced !== 0)) throw new Error('Source underwent character replacement and cannot produce verbatim byte quotes; fix the source file and re-read');
  const nodes = parsed.model.nodes as QuoteNode[];
  const locate = originalQuoteLocator(raw, parsed.source_sha256, nodes);
  return candidates.map(({ item, selector, text }, index) => ({ ordinal: index + 1, item, selector, quotes: locate(selector, text) }));
}

async function main() {
  const { values } = parseArgs({ options: { source: { type: 'string' }, model: { type: 'string' }, candidates: { type: 'string' }, out: { type: 'string' } }, strict: true });
  if (!values.source || !values.model || !values.candidates || !values.out) throw new Error('Usage: locate-quotes.ts --source <source_file> --model <model_json> --candidates <candidates_json> --out <result_json>');
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(values.source));
  const parsed: unknown = JSON.parse(await readFile(values.model, 'utf8'));
  const candidates: unknown = JSON.parse(await readFile(values.candidates, 'utf8'));
  if (!Array.isArray(candidates) || candidates.some(row => !isRecord(row) || typeof row.item !== 'string' || typeof row.selector !== 'string' || typeof row.text !== 'string')) throw new Error('candidates must be an array of {item, selector, text} objects');
  const results = locateCandidates(raw, parsed, candidates as Candidate[]);
  await writeFile(values.out, JSON.stringify(results, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(`Candidates: ${results.length}; unique: ${results.filter(row => row.quotes.length === 1).length}; not found: ${results.filter(row => row.quotes.length === 0).length}; multiple: ${results.filter(row => row.quotes.length > 1).length}`);
}

if (import.meta.main) main().catch((error) => { console.error(`Quote location failed: ${error instanceof Error ? error.message : String(error)}. Next: check inputs, source digest, and local files and retry.`); process.exitCode = 1; });
