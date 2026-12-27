import { isRecord } from './text.ts';

/** The headings of the machine-readable part of an answer: the one the Hub has had, and the one it will have. */
export const ANSWER_HEADINGS: readonly string[] = ['供模型引用', 'Machine-readable answer'];

/**
 * The machine-readable part of an answer of the Hub that was kept as text (a saved answer file, the output of a tool that printed the answer):
 * the JSON after the last heading of the block the Hub writes for the model. `marked` refuses a text without that heading, for a file that
 * may not be an answer at all. A live call does not come here: it reads the result's structuredContent (hubTools).
 */
export function envelopeOf(text: string, need: { marked?: boolean } = {}): Record<string, unknown> | null {
  const marker = Math.max(...ANSWER_HEADINGS.map((heading) => text.lastIndexOf(heading)));
  if (marker < 0 && need.marked === true) return null;
  const start = text.indexOf('{', marker < 0 ? 0 : marker), end = text.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try { const value = JSON.parse(text.slice(start, end + 1)); return isRecord(value) ? value : null; } catch { return null; }
}
