// What the log of a run says of a command that was read again (repeat-read.ts). The executor writes a line behind each read and one at the end; the name in front is that of its method:
//   #### repeat_read 3/10 at=2026-12-25T10:00:05 lines=7 until=1,2
//   #### repeat_read end=found reads=3 seconds=5
// until has the numbers of the patterns that stood in the output of this read, and end=found says that the last read had them all. The checks see the output of the last read alone, which the log prints under each of them. Those
// before it stand in the session. How the log counts the steps of a plan is here too, for whoever lays its lines to them.

/** What a row says of its step, for the people who read the workbook: behind the words of the plan, that the command is read again. */
export const repeatWords = (times: number, pause: number): string => `（要找的文字还没有出现就隔 ${pause} 秒再读，最多读 ${times} 次）`;
/** The words of the plan alone: the log names a step by those of its row. */
export const withoutRepeatWords = (text: string): string => text.replace(/\s*（要找的文字还没有出现就隔 \d+ 秒再读，最多读 \d+ 次）\s*$/, '');

/**
 * One command that was read again. step: the number the log has for the step. sends: how often it was sent, one more than there are reads where the session ended before one was read. of: how often it is read at most. reads: for
 * each read the patterns that stood in its output, by their numbers from 1. end: why the reads ended, null where the log does not say it.
 */
export interface RepeatRun { step: number | null; command: string; sends: number; of: number; reads: number[][]; end: string | null; seconds: number | null }

const STAMP = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d ?/, READ = /^#{2,}\s*\S+ (\d+)\/(\d+) at=\S+ lines=\d+ until=(-|\d+(?:,\d+)*)\s*$/, END = /^#{2,}\s*\S+ end=(\w+) reads=(\d+) seconds=(\d+)\s*$/;
const LEFT_OUT = /^#{2,}\s*\(\d+ characters left out\)$/, STEP = /^#{3,}\s*step\s*(\d+)\s*:/i, SENT = /^\S+(?: - sends command in \w+|\s+executes command)\s*:\s*(.*)$/;
/** The commands of a log that were read again, in their order. */
export function repeatRuns(log: string): RepeatRun[] {
  const runs: RepeatRun[] = [];
  let step: number | null = null, command = '', open: RepeatRun | null = null;
  for (const text of log.split(/\r?\n/)) {
    const line = text.replace(STAMP, '').trimEnd(), sent = SENT.exec(line), begins = STEP.exec(line), read = READ.exec(line), end = END.exec(line);
    if (sent) { if (open && sent[1] === open.command) open.sends++; else open = null; command = sent[1]!; }
    else if (read) { if (read[1] === '1') runs.push(open = { step, command, sends: 1, of: Number(read[2]), reads: [], end: null, seconds: null }); open?.reads.push(read[3] === '-' ? [] : read[3]!.split(',').map(Number)); }
    else if (end) {
      // A log that was shortened, or that lost its beginning, may have the last line without the first read: then the step and the command that it belongs to are not known.
      if (!open) runs.push(open = { step: null, command: '', sends: Number(end[2]), of: 0, reads: [], end: null, seconds: null });
      open.sends = Math.max(open.sends, Number(end[2])); open.end = end[1]!; open.seconds = Number(end[3]); open = null;
    }
    else if (begins) { step = Number(begins[1]); open = null; }
    else if (LEFT_OUT.test(line)) step = null;  // the line with the number of a step may be among what is not there
  }
  return runs;
}
/** Whether a check that failed is the one by which the executor says that a read did not come to its end. It is none of the plan, and the text under it is the reason and no output of the device. */
export const isCutRead = (text: string): boolean => /\bevery read ends at its prompt\b/.test(text);
/** That reason, as the log has it under the line of the check. */
export const cutReason = (log: string | null, line: number): string => (log ?? '').split(/\r\n|\n|\r/)[line]?.replace(STAMP, '').trim() ?? '';
const bare = (text: string): string => text.replace(/\s+/g, ' ').trim();
/** A step of a plan as far as the log counts it: the executor numbers the steps from 2, with a number of its own for each check and each cell that is taken. */
export interface CountedStep { command?: string; checks: number; cell?: boolean }
const numbersOf = (steps: readonly CountedStep[]): number[] => { let next = 2; return steps.map(({ checks, cell }) => { const own = next; next += 1 + checks + (cell ? 1 : 0); return own; }); };
/**
 * The commands that were read again by the place of their step in the plan. Where the step of a number has another command, the executor counts in another way, and they are laid to the steps with a check that have this command, in their
 * order: from the end where the log came back without its beginning.
 */
export function placedRuns(steps: readonly CountedStep[], all: readonly RepeatRun[], cut: boolean): Map<number, RepeatRun> {
  const runs = all.filter((run) => run.command !== ''), numbers = numbersOf(steps), isOf = (at: number, run: RepeatRun): boolean => steps[at]?.command !== undefined && bare(steps[at].command) === bare(run.command);
  const named = runs.map((run) => numbers.indexOf(run.step ?? -1));
  if (runs.every((run, n) => isOf(named[n]!, run))) return new Map(runs.map((run, n) => [named[n]!, run]));
  const placed = new Map<number, RepeatRun>(), order = <T>(list: readonly T[]): T[] => (cut ? [...list].reverse() : [...list]), places = order([...steps.keys()].filter((at) => steps[at]!.checks > 0));
  let from = 0;
  for (const run of order(runs)) { const at = places.findIndex((place, n) => n >= from && isOf(place, run)); if (at < 0) continue; placed.set(places[at]!, run); from = at + 1; }
  return placed;
}
/**
 * The steps of a plan whose command the log has where it has their number, each with the name of the device that it was sent to. whole: the log has all of the step, and with it whether its command was read again. A log can be without its beginning, or shortened within a step, and an executor
 * can count in another way.
 */
export function sentIn(log: string, steps: readonly CountedStep[]): Map<number, { device: string; whole: boolean }> {
  const numbers = numbersOf(steps), found = new Map<number, { device: string; whole: boolean }>();
  let at = -1, sent = false;
  for (const text of log.split(/\r?\n/)) {
    const line = text.replace(STAMP, ''), begins = STEP.exec(line), [, device, command] = /^(\S+) - sends command in \w+\s*:\s*(.*)$/.exec(line) ?? [];
    if (begins) { at = numbers.indexOf(Number(begins[1])); sent = false; }
    else if (LEFT_OUT.test(line)) { const one = found.get(at); if (one) one.whole = false; at = -1; }
    // Behind the command of a step can stand what the executor sends of its own.
    else if (device !== undefined && !sent) { const own = steps[at]?.command; sent = true; if (own && bare(own) === bare(command!)) found.set(at, { device, whole: true }); }
  }
  return found;
}
/** A step whose texts were not all there before the read with this number: read once, it would have failed. step, of and texts, how many texts that were, are there where the log says them. */
export interface LaterRead { step?: number; read: number; of?: number; texts?: number }
export const laterReads = (log: string): LaterRead[] => repeatRuns(log).flatMap(({ step, sends, reads, of, end }) => (end === 'found' && sends > 1 ? [{ ...(step === null ? {} : { step }), read: sends, ...(of ? { of } : {}), ...(reads.length === sends ? { texts: reads.at(-1)!.length } : {}) }] : []));

const ENDS: Readonly<Record<string, string>> = { found: 'the last output had all that its checks look for', timeout: 'the last read did not come to an end in time', session: 'the session ended during the last read' };
/** How often a command was read, for whoever asks why a check did not hold. Model-facing. */
export const readsSaid = ({ sends, of, seconds, end }: Pick<RepeatRun, 'sends' | 'of' | 'seconds' | 'end'>): string => `The executor read it ${sends} time${sends === 1 ? '' : 's'}${seconds === null ? '' : ` in ${seconds} s`}, at most ${of}: ${ENDS[end ?? ''] ?? 'no output had all that its checks look for'}. The checks see the last output alone`;
/** In which reads the text with this number stood. Model-facing. */
export function stoodSaid(reads: readonly (readonly number[])[], pattern: number): string {
  const found = reads.flatMap((one, at) => (one.includes(pattern) ? [at + 1] : [])), list = found.join(', ').replace(/, (\d+)$/, ' and $1');
  return !found.length ? `its text stood in none of the ${reads.length} outputs` : found.length === reads.length ? `its text stood in each of the ${reads.length} outputs` : `its text stood in the output of read${found.length > 1 ? 's' : ''} ${list} of ${reads.length}`;
}
