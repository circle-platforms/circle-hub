// An answer of the Hub as the client hands it to the model: sentences for a reader and, below a heading, the whole answer as JSON.
// A script decides on the fields of that JSON: the sentences are reworded without notice.
import { DELIVERY_DISPOSITION } from '../../../contracts/generated/vocabulary.ts';
import type { Reply, Turn } from '../scripted-model.ts';

export type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
/** The object a field holds, or an empty one, so that what hangs below a missing field reads as missing. */
export const rowOf = (value: unknown): Row => (isRow(value) ? value : {});
export const rowsOf = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRow) : []);
export const stringsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []);

/** The heading the Hub has had, and the one it has from the next version on. */
const HEADINGS: readonly string[] = ['供模型引用', 'Machine-readable answer'];
/** What a check says of an answer without that JSON: a client keeps a result it finds too long in a file and gives the model its path. */
export const NO_FIELDS = '回答里没有可读的 JSON 部分；客户端会把过长的回答存成文件，只给模型路径；下一步缩小范围后重跑';

/** The sentences of an answer, and its fields: null where the client did not hand the JSON over whole. */
export function partsOf(text: string): { words: string; fields: Row | null } {
  const lines = text.split('\n');
  // The JSON is one line: a heading inside it is no line of its own, and what a client adds below it is not read.
  const at = lines.findLastIndex((line) => HEADINGS.includes(line));
  if (at < 0) return { words: text, fields: null };
  let value: unknown;
  try { value = JSON.parse(lines[at + 1] ?? ''); } catch { value = null; }
  return { words: lines.slice(0, at).join('\n'), fields: isRow(value) ? value : null };
}

/** The run that start_run opened: its number, its record, the stored result of a run the Hub checked at once with the items in each partition, and its items. */
export interface Started { run: string; record: string | null; result: string | null; counts: Row; items: Row[] }
/** What the model was shown: the fields of each answer, the sentences, the first run that was started and what get_nodes gave of records, by reference. */
export interface Shown { answers: (Row | null)[]; words: string; started: Started | null; records: Map<string, unknown> }
const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null);

export function shownIn(turns: ReadonlyArray<{ readonly toolResults: ReadonlyArray<{ readonly text: string }> }>): Shown {
  const parts = turns.flatMap((turn) => turn.toolResults.map((result) => partsOf(result.text)));
  const shown: Shown = { answers: parts.map(({ fields }) => fields), words: parts.map(({ words }) => words).join('\n'), started: null, records: new Map() };
  for (const answer of shown.answers) {
    if (answer?.call_result !== 'ok') continue;
    const run = rowOf(answer.run), result = rowOf(answer.result), content = rowOf(answer.content);
    if (typeof run.run === 'string') shown.started ??= { run: run.run, record: textOf(answer.record), result: textOf(result.reference), counts: rowOf(result.counts), items: rowsOf(run.items) };
    // The Hub gives no text of what it withholds, and a source need not be JSON.
    if (typeof content.reference === 'string' && typeof content.text === 'string') try { shown.records.set(content.reference, JSON.parse(content.text)); } catch { /* no record */ }
  }
  return shown;
}

/** The claims of the whole run in its stored result. */
export const runClaims = ({ result }: Started): string[] => (result === null ? [] : [`${result}#/cross_item`]);
/** A stored result in pieces, each item and then the claims of the whole run: as one piece it is longer than what a client hands over. */
export const resultPieces = (started: Started): string[] => (started.result === null ? [] : [
  ...DELIVERY_DISPOSITION.flatMap((disposition) => Array.from({ length: Number(started.counts[disposition] ?? 0) }, (_, at) => `${started.result}#/partitions/${disposition}/${at}`)),
  ...runClaims(started),
]);
const itemsRead = ({ started, records }: Shown): Row[] => [...records].flatMap(([reference, record]) => (started !== null && started.result !== null && reference.startsWith(`${started.result}#/partitions/`) ? [rowOf(record)] : []));

/** The statement of a claim. Its text is there to be quoted in a report. */
export interface Statement { item: string | null; verdict: unknown; reason: unknown; code: unknown; text: unknown; data: Row }
const statementOf = (claim: Row, item: string | null): Statement => {
  const { verdict, reason, code, text, data } = rowOf(claim.statement);
  return { item, verdict, reason, code, text, data: rowOf(data) };
};

/** What the pieces that were read state of one requirement, each claim with its item; a claim of the whole run has none. */
export function statementsOf(shown: Shown, requirement: string): Statement[] {
  const own = (row: Row): boolean => row.requirement === requirement;
  return [
    ...itemsRead(shown).flatMap((item) => rowsOf(item.requirements).filter(own).flatMap((row) => rowsOf(row.claims)).map((claim) => statementOf(claim, textOf(item.item)))),
    ...(shown.started === null ? [] : runClaims(shown.started)).flatMap((reference) => rowsOf(shown.records.get(reference))).filter(own).map((claim) => statementOf(claim, null)),
  ];
}

/** The layers of the items that came to no verdict: every one but pass and fail leaves its question open. */
export const openLayersOf = (shown: Shown): Row[] =>
  itemsRead(shown).flatMap((item) => rowsOf(item.requirements)).flatMap((row) => rowsOf(row.layers)).filter((layer) => layer.verdict !== 'pass' && layer.verdict !== 'fail');

export const readCalls = (references: readonly string[]): Reply => references.map((reference) => ({ tool: 'mcp__hub__get_nodes', input: { reference } }));

/** Starts a run, reads what its answer names, and ends. An answer is given whole, so there is no page to follow. */
export function startThenRead(turn: Pick<Turn, 'index' | 'toolResults'>, start: Reply, references: (started: Started) => readonly string[], done: string): Reply {
  if (turn.index === 0) return start;
  const { started } = shownIn([turn]);
  const calls = started === null ? [] : readCalls(references(started));
  return calls.length === 0 ? [{ text: done }] : calls;
}
