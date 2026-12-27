// The specifications that a run of a compile is bound to, and what a plan can quote of them. The Hub reads a quote in the sources of the run that it judges and nowhere else, and refuses the whole hand-in for one quote of another original
// (scopeProblem in hub/runs/engine/exact.ts). A plan run is therefore bound to the specifications of its recomposition run, by their digests: the Hub and the self-check judge a quote of one by the same bytes, and a file of the store that
// was changed since is not read in its place.
import WORKFLOW from '../workflow.json' with { type: 'json' };
import { isRecord } from './text.ts';

/** The input that has them, of a recomposition run and of a plan run alike. */
const SLOT = 'evidence', TAKEN: readonly string[] = WORKFLOW.inputs.find((input) => input.slot === SLOT)!.accepts;
const ORIGINAL = /^src:([0-9a-f]{64})$/;
/** Of a longer text the checks of the Hub read nothing (MAX_CHECK_READ_BYTES in contracts/src/pack.ts). */
export const MAX_FRAGMENT_BYTES = 1024 * 1024;

export interface SpecificationSource { reference: string; digest: string; media_type: string; artifact?: string }
/** Those among the sources of a run, each once, that a plan run takes: Markdown and plain text, which have lines to quote. */
export function boundSpecifications(run: unknown): SpecificationSource[] {
  const found = new Map<string, SpecificationSource>();
  for (const { slot, reference, media_type, artifact } of isRecord(run) && Array.isArray(run.sources) ? run.sources.filter(isRecord) : []) {
    const digest = typeof reference === 'string' ? ORIGINAL.exec(reference)?.[1] : undefined;
    if (slot === SLOT && digest !== undefined && typeof media_type === 'string' && TAKEN.includes(media_type.split(';')[0]!.trim().toLowerCase()))
      found.set(digest, { reference: `src:${digest}`, digest, media_type, ...(typeof artifact === 'string' ? { artifact } : {}) });
  }
  return [...found.values()];
}
/** The input of a start_run that binds a plan run to those of this run; empty where there is none. */
export function specificationInput(run: unknown): { evidence?: Array<{ reference: string; artifact?: string }> } {
  const bound = boundSpecifications(run).map(({ reference, artifact }) => ({ reference, ...(artifact === undefined ? {} : { artifact }) }));
  return bound.length ? { evidence: bound } : {};
}

/** The text of one as the Hub reads it, without a byte order mark and without NUL. Null for one that a plan cannot quote: it is not in UTF-8, which is all that is read here, or too long. */
export function specificationText(bytes: Uint8Array, mediaType: string): string | null {
  const charset = /;\s*charset\s*=\s*"?([^;"\s]+)/i.exec(mediaType)?.[1]?.toLowerCase();
  if (bytes.length > MAX_FRAGMENT_BYTES || charset !== undefined && charset !== 'utf-8' && charset !== 'utf8') return null;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replaceAll('\0', ''); } catch { return null; }
}
/** Where a line ends for the file reader of the client. By its numbers the task names the lines of a specification, and a writer gives them back in `line_range`. */
export const LINE_END = /\r\n|[\n\r\u2028\u2029]/;
/** Where each line of a text begins and ends, its end left out. Behind the last end no line begins. */
export function linesIn(text: string): Array<[number, number]> {
  const lines: Array<[number, number]> = [];
  let from = 0;
  for (const end of text.matchAll(new RegExp(LINE_END, 'g'))) { lines.push([from, end.index]); from = end.index + end[0].length; }
  return from < text.length ? [...lines, [from, text.length]] : lines;
}
/** Where the words begin and end that a locator picks in the text of a specification, characters counted from its first line on; or what is wrong with the locator. */
export function pickedIn(text: string, locator: Readonly<Record<string, unknown>>): [number, number] | string {
  const { line_range, span } = locator as { line_range?: [number, number]; span?: [number, number] };
  let [from, to] = [0, text.length];
  if (line_range) {
    const lines = linesIn(text), [first, last] = line_range;
    if (last < first || last > lines.length) return `line_range [${first}, ${last}] out of range (1..${lines.length})`;
    [from, to] = [lines[first - 1]![0], lines[last - 1]![1]];
  }
  if (span) {
    if (span[1] <= span[0] || span[1] > to - from) return `span [${span.join(', ')}] out of range (0..${to - from})`;
    [from, to] = [from + span[0], from + span[1]];
  }
  return /[^\p{White_Space}]/u.test(text.slice(from, to)) ? [from, to] : `${JSON.stringify(locator)} picks only blanks; a quote has words`;
}
/** The texts of those of a run by their references, as far as `objects` has them by their digests (loadRunLoweringInputs in plan-ir.ts). */
export function specificationTexts(run: unknown, objects?: Readonly<Record<string, unknown>>): Map<string, string> {
  return new Map(boundSpecifications(run).flatMap(({ reference, digest }) => { const text = objects?.[digest]; return typeof text === 'string' ? [[reference, text] as const] : []; }));
}
