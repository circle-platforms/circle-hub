// The parts of a failure analysis that quote something, each held against its source when the conclusion is handed back. A part that does not
// hold is left out with the reason, and the conclusion is kept: the analysis is not asked again (decision 388), so refusing the whole of it for
// one part lost what did hold, and a part first checked at the delivery was found wrong when nothing could be done about it.
import { evidenceOf, notAtWork, outputsOf, type FailurePacket } from './failure-packet.ts';
import { AttributionCallError, authorConflictProblems, readNotesForModel, type AuthorConflict } from './delivery.ts';
import { commandLeftUnnamed, deviceQuoteMatches, quotesSpecification } from './generated/skills/failure-attribution/attribution/index.ts';
import { quotedIn } from './specification-quote.ts';
import { saysUnsupported } from './unsupported.ts';
import { isRecord } from './text.ts';

const OPTIONAL = ['cause', 'root_cause', 'evidence', 'attribution', 'defect_candidate', 'author_conflict'] as const;
const LINE_MIN = 4;
/** What the reasons name the part of a finding by that shows that the function took effect. */
export const IN_FORCE = 'defect_candidate.in_force';

/** The lines of a source a quote stands for, in the order of the source: the quote as it is where a line holds it, otherwise every line the quote holds whole. A line joined to the next one, or given a remark, is still that line. One that is only a part of another that the quote holds is none. */
function sourceLines(quote: string, lines: readonly string[]): string[] {
  const plain = (line: string): string => line.replace(/\r/g, '').trim(), said = plain(quote);
  if (!said) return [];
  if (lines.some((line) => line.replace(/\r/g, '').includes(said))) return [said];
  const all = [...new Set(lines.map(plain))].filter((line) => line.length >= LINE_MIN), held = new Set<string>();
  let rest = said;
  for (const line of all.toSorted((a, b) => b.length - a.length)) if (rest.includes(line)) { held.add(line); rest = rest.replaceAll(line, '\n'); }
  return all.filter((line) => held.has(line));
}
/** The longest of these lines alone: a conflict with the manual is about one sentence of the author. */
export const sourceLine = (quote: string, lines: readonly string[]): string | null => sourceLines(quote, lines).reduce<string | null>((longest, line) => (longest === null || line.length > longest.length ? line : longest), null);

export interface NoteSources {
  autoid: string;
  packet: unknown;
  noteMax: number;
  /** The device output of the case in this round; absent when it cannot be read here. */
  deviceTexts?: readonly string[];
  /** The title, the steps and the expected results of the case as its author wrote them. */
  authored?: { all: readonly string[]; expected: readonly string[] };
  /** The entries of the manual and command tree the plan run locked and the specifications bound to the compile, by reference; absent when they cannot be read here. */
  statements?: (reference: string) => Promise<ReadonlyMap<string, string> | null>;
  /** The commands an entry of the manual or the command tree speaks of, or a passage of a specification, as places in the tree; null where that is not known. */
  commandsOf?: (reference: string, passage: string) => Promise<readonly string[] | null>;
}

/** The quote of a specification as its file has it: a sentence of a wrapped paragraph is handed back as one line. */
const asInFile = (conflict: AuthorConflict, text: string | undefined): AuthorConflict => (text === undefined || !quotesSpecification(conflict.reference) ? conflict : { ...conflict, manual: quotedIn(text, conflict.manual) ?? conflict.manual });

const commandWords = (path: string): string => decodeURIComponent(path.split('/').slice(2).join(' '));
/** An author names a setting by the last word of its command, also one he leaves as it is: 44 of 75 cases of one compile did. A short word stands in others too. */
const lastWord = (path: string): string => { const word = decodeURIComponent(path.split('/').at(-1)!); return word.length > 5 ? word : commandWords(path); };
/**
 * What of an entry is no command of this case: the plan that ran sends none of the commands the entry speaks of, and no line of the author has their words. Six of
 * ten conflicts recorded in one compile quoted such an entry; two of the cases left out for it passed on the device later.
 */
function foreignCommands(packet: unknown, about: readonly string[] | null, authored: readonly string[]): readonly string[] | null {
  const sent = isRecord(packet) && Array.isArray(packet.commands) ? packet.commands.filter(isRecord).map((one) => String(one.path)) : [];
  if (!about?.length || !sent.length) return null;
  const related = (path: string): boolean => sent.some((one) => one === path || one.startsWith(path + '/') || path.startsWith(one + '/')) || authored.some((line) => line.includes(commandWords(path)) || new RegExp(`(?<![A-Za-z\\d])${lastWord(path).replaceAll(/[^\w ]/g, '\\$&')}(?![A-Za-z\\d])`).test(line));
  return about.some(related) ? null : about.map(commandWords);
}

/** The words that the lines name which a conclusion gives as what shows the function at work (`in_force`), or why they are none: only what a device or a test host printed counts, and nothing of the output that failed (`actual`, or what a failed check read). */
export function shownInForce(ref: unknown, actual: string, from: Pick<NoteSources, 'packet' | 'noteMax' | 'deviceTexts'>): { text: string } | { problem: string } {
  const got = isRecord(ref) ? evidenceOf(from.packet, ref, from.noteMax, true) : { problem: 'names no lines of a device output' };
  if ('problem' in got) return { problem: got.problem };
  const problem = from.deviceTexts?.length && !from.deviceTexts.some((output) => deviceQuoteMatches(output, got.text)) ? 'is not in the device output of this round' : notAtWork(got.text, actual, outputsOf(from.packet as FailurePacket));
  return problem === null ? got : { problem };
}

export async function settleNoteParts(given: Record<string, unknown>, from: NoteSources): Promise<{ given: Record<string, unknown>; left: string[] }> {
  const kept: Record<string, unknown> = { ...given }, left: string[] = [];
  const drop = (part: string, why: string): void => { delete kept[part]; left.push(`${part}: ${why}`); };
  const passage = (ref: unknown): string | { problem: string } => {
    if (!isRecord(ref)) return typeof ref === 'string' ? ref : { problem: 'names no lines of a device output' };
    const got = evidenceOf(from.packet, ref, from.noteMax);
    return 'problem' in got ? { problem: got.problem } : got.text;
  };
  if (isRecord(kept.evidence)) { const got = passage(kept.evidence); if (typeof got === 'string') kept.evidence = got; else drop('evidence', got.problem); }
  if (isRecord(kept.defect_candidate) && isRecord(kept.defect_candidate.actual)) {
    const got = passage(kept.defect_candidate.actual);
    if (typeof got === 'string') kept.defect_candidate = { ...kept.defect_candidate, actual: got }; else drop('defect_candidate', got.problem);
  }
  // Without the lines that show that the function took effect the finding stands, and it closes no case (functions/device-defect.ts).
  if (isRecord(kept.defect_candidate) && kept.defect_candidate.in_force !== undefined && kept.defect_candidate.in_force !== null) {
    const got = shownInForce(kept.defect_candidate.in_force, String(kept.defect_candidate.actual), from);
    kept.defect_candidate = { ...kept.defect_candidate, in_force: 'text' in got ? got.text : null };
    if ('problem' in got) left.push(`${IN_FORCE}: ${got.problem}`);
  }
  /** Keeps a part as a note holds it. One that a note does not take, a passage of a file that is too long for it as well, is left out like any other and does not cost the whole conclusion. */
  const keep = (part: (typeof OPTIONAL)[number], value: unknown): void => {
    try { kept[part] = readNotesForModel({ cases: { [from.autoid]: { judged: '-', remedy: '-', [part]: value } } }, [from.autoid]).cases[from.autoid]![part]; }
    catch (error) { if (!(error instanceof AttributionCallError)) throw error; drop(part, error.fact); }
  };
  for (const part of OPTIONAL) if (kept[part] !== undefined) keep(part, kept[part]);
  const quoted = (text: unknown): boolean => from.deviceTexts!.some((output) => deviceQuoteMatches(output, String(text)));
  if (kept.evidence !== undefined && from.deviceTexts?.length && !quoted(kept.evidence)) drop('evidence', 'the passage is not in the device output of this round');
  if (kept.defect_candidate !== undefined && kept.author_conflict !== undefined) {
    for (const part of ['defect_candidate', 'author_conflict']) drop(part, 'the conclusion names both the device and the test case as the cause');
  }
  if (isRecord(kept.defect_candidate)) {
    // Several expected results that are quoted together stay together: which of them failed is not known here.
    const expected = from.authored ? sourceLines(String(kept.defect_candidate.expected), from.authored.expected).join('\n') : String(kept.defect_candidate.expected);
    if (from.authored && expected === '') drop('defect_candidate', 'expected quotes no expected result of the test case');
    else if (from.deviceTexts?.length && !quoted(kept.defect_candidate.actual)) drop('defect_candidate', 'actual is not in the device output of this round');
    else kept.defect_candidate = { ...kept.defect_candidate, expected };
  }
  if (isRecord(kept.author_conflict) && from.authored) {
    const author = sourceLine(String(kept.author_conflict.author), from.authored.all);
    if (author === null) drop('author_conflict', 'author quotes no line of the test case');
    else {
      const claim = { ...kept.author_conflict, author } as AuthorConflict, statements = await from.statements?.(claim.reference) ?? null;
      const manual = statements?.get(claim.reference), conflict = asInFile(claim, manual), foreign = manual === undefined ? null : foreignCommands(from.packet, await from.commandsOf?.(conflict.reference, conflict.manual) ?? null, from.authored.all);
      if (statements !== null && manual === undefined) drop('author_conflict', `reference ${conflict.reference.slice(0, 200)} is no entry of the manual and command tree this run locked and no specification bound to this compile`);
      else if (quotesSpecification(conflict.reference) && saysUnsupported(conflict.manual) && !(typeof kept.evidence === 'string' && saysUnsupported(kept.evidence))) drop('author_conflict', 'the quoted line says that something is not supported, and a specification also says so of the product before its change');
      else if (foreign !== null) drop('author_conflict', `the quoted text is about ${foreign.join(', ')}; the plan that ran does not send it and no line of the test case has these words`);
      else if (manual !== undefined && commandLeftUnnamed(conflict.reference, manual, conflict.manual)) drop('author_conflict', 'the manual paragraph says "该命令" without naming the command, so it is not known to speak of a command of this case; an entry under /commands/<command> is known to');
      else if (manual !== undefined && authorConflictProblems(from.autoid, conflict, { authored: { [from.autoid]: from.authored.all }, statements: statements! }).length) drop('author_conflict', 'manual is not in the words of what the reference names, or a quote is too short to say what conflicts');
      else keep('author_conflict', conflict);
    }
  }
  return { given: kept, left };
}
