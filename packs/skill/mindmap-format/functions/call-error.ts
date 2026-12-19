import { createHash } from 'node:crypto';
import type { CallErrorCategory as CallCategory } from './generated/vocabulary.ts';

export type { CallCategory };
const CATEGORY_TEXT: Record<CallCategory, string> = {
  invalid_parameters: 'Invalid parameters', permission_denied: 'Permission denied', not_found: 'Not found', occupied: 'Occupied', temporarily_unavailable: 'Temporarily unavailable',
};
const isRecord = (v: unknown): v is { [k: string]: unknown } => typeof v === 'object' && v !== null && !Array.isArray(v);
const sha256Hex = (v: Uint8Array | string) => createHash('sha256').update(v).digest('hex');
const trimEnd = (t: string) => t.trim().replace(/[。.!！?？;；]+$/u, '');
export const formatMindmapError = (c: CallCategory, fact: string, next: string) => `${CATEGORY_TEXT[c]}: ${trimEnd(fact)}. Next: ${trimEnd(next)}.`;

export class MindmapCallError extends Error {
  readonly category: CallCategory; readonly fact: string; readonly next_action: string;
  constructor(category: CallCategory, fact: string, next_action: string) {
    super(formatMindmapError(category, fact, next_action));
    this.name = 'MindmapCallError'; this.category = category; this.fact = fact; this.next_action = next_action;
  }
}

export function normalizeMindmap(bytes: Uint8Array, maxBytes?: number): { bytes: Uint8Array; before_sha256: string; after_sha256: string; transformations: string[] } {
  if (maxBytes !== undefined && bytes.length > maxBytes) throw new MindmapCallError('invalid_parameters', `Mindmap file exceeds the ${Math.floor(maxBytes / (1024 * 1024))} MiB limit`, 'Provide a single complete mindmap within the size limit and retry');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { throw new MindmapCallError('invalid_parameters', 'Mindmap is not valid UTF-8; no guessed repair is performed', 'Re-export the mindmap as valid UTF-8 and retry'); }
  const transformations: string[] = [];
  if (text.startsWith('\uffff\ufeff')) { text = text.slice(2); transformations.push('Removed KityMinder export header U+FFFF U+FEFF'); }
  else if (text.startsWith('\uffff\uffff')) { text = text.slice(2); transformations.push('Removed leading U+FFFF U+FFFF header'); }
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new MindmapCallError('invalid_parameters', 'Mindmap is not valid JSON; only the two declared normalizations are allowed', 'Re-export valid JSON; only declared export headers and a single-element outer array can be normalized'); }
  if (Array.isArray(value)) {
    if (value.length !== 1 || !isRecord(value[0])) throw new MindmapCallError('invalid_parameters', 'Mindmap outer array must contain exactly one object', 'Provide a single mindmap object or a one-element array containing it');
    const element = text.trim().slice(1, -1).trim();
    if (isRecord(value[0].root)) { text = element; value = value[0]; } else { text = `{"root":${element}}`; value = { root: value[0] }; }
    transformations.push('Unwrapped single-element array into root object without rewriting element text');
  }
  if (!isRecord(value) || !isRecord(value.root) || !isRecord(value.root.data) || (value.root.children !== undefined && !Array.isArray(value.root.children))) throw new MindmapCallError('invalid_parameters', 'Normalized mindmap does not match KityMinder {root:{data,children}} shape', 'Provide a test mindmap containing a root.data object and optional children array');
  const out = Buffer.from(text, 'utf8');
  return { bytes: out, before_sha256: sha256Hex(bytes), after_sha256: sha256Hex(out), transformations };
}
