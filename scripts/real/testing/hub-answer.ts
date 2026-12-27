// Synthetic answers in the shape the Hub gives them, for the tests of the scenarios.
import type { LoggedTurn } from '../lib/accept.ts';
import type { Row } from '../lib/answer.ts';

export const RUN = `run_${'0'.repeat(26)}`, RECORD = `rec:${'a'.repeat(64)}`, RESULT = `rec:${'b'.repeat(64)}`;

/** An answer as a client shows it: sentences, the heading, and the whole answer on one line. */
export const answerText = (answer: Row, words = 'Synthetic sentences.'): string => `${words}\n\nMachine-readable answer\n${JSON.stringify({ ...answer, trace: '1'.repeat(32) })}`;
export const refusalText = (code: string): string => answerText({ call_result: 'error', errors: [{ code, message: 'Synthetic refusal', fix: 'Synthetic next step' }] });
export const contentText = (reference: string, value: unknown): string => answerText({ call_result: 'ok', errors: [], content: { reference, read_tier: 'model_readable', readable: true, text: JSON.stringify(value) } });

/** An item of a stored result: the statements of its claims by requirement, and the layers where a test reads them. */
export interface StoredItem { item: string; claims: Record<string, Row[]>; layers?: Row[] }
export interface SyntheticRun {
  run?: string; record?: string;
  /** null for a run that is open: the Hub has no result of it yet. */
  result?: string | null;
  items?: Row[]; stored?: StoredItem[];
  /** The statements of the claims of the whole run, by requirement. */
  whole?: Record<string, Row[]>;
  /** Parts of the run record, by their JSON Pointer without the first slash. */
  parts?: Record<string, unknown>;
  words?: string;
}

/** The answer of start_run, and then what get_nodes gives of the stored result and of the record. */
export function runTexts({ run = RUN, record = RECORD, result = RESULT, items = [], stored = [], whole = {}, parts = {}, words }: SyntheticRun = {}): string[] {
  const counts = { accepted: stored.length, rejected: 0, quarantined: 0, pending: 0, unknown: 0 };
  return [
    answerText({ call_result: 'ok', errors: [], record, run: { run, items }, ...(result === null ? {} : { result: { reference: result, counts } }) }, words),
    ...(result === null ? [] : [
      ...stored.map(({ item, claims, layers = [{ layer: 'static', verdict: 'pass' }] }, at) => contentText(`${result}#/partitions/accepted/${at}`, {
        item, label: item, requirements: Object.entries(claims).map(([requirement, statements]) => ({ requirement, layers, status: 'satisfied', claims: statements.map((statement) => ({ statement })) })),
      })),
      contentText(`${result}#/cross_item`, Object.entries(whole).flatMap(([requirement, statements]) => statements.map((statement) => ({ requirement, statement })))),
    ]),
    ...Object.entries(parts).map(([pointer, value]) => contentText(`${record}#/${pointer}`, value)),
  ];
}

/** The log of a scenario that starts one run and reads what it names in one turn. */
export const turnsOf = ([first, ...read]: readonly string[]): LoggedTurn[] => {
  const results = (texts: readonly string[]): LoggedTurn['toolResults'] => texts.map((text, at) => ({ id: `r${at}`, text, isError: false }));
  return [
    { index: 0, toolResults: [], tools: ['mcp__hub__start_run'] },
    ...(first === undefined ? [] : [{ index: 1, toolResults: results([first]), tools: read.map(() => 'mcp__hub__get_nodes') }]),
    ...(read.length === 0 ? [] : [{ index: 2, toolResults: results(read), tools: [] }]),
  ];
};

/** The counts of a board or of a group of it, with the shares that belong to them. */
export const figures = (counts: Record<'cases' | 'missing' | 'vague' | 'negative', number>): { counts: Row; ratios: Row } =>
  ({ counts, ratios: Object.fromEntries((['missing', 'vague', 'negative'] as const).map((key) => [key, { num: counts[key], den: counts.cases }])) });
export interface SyntheticBoard { groups?: Record<string, Row>; totals?: Row; verdict?: string; words?: string }
/** The log of a quality board: its groups are the items of the run, its totals a claim of the whole run. */
export const boardTurns = ({ groups = {}, totals = {}, verdict = 'pass', words = 'Passed: Totals: synthetic. So the board describes the indexed test cases, not the whole test suite.' }: SyntheticBoard = {}): LoggedTurn[] =>
  turnsOf(runTexts({ words, items: Object.entries(groups).map(([id, fields]) => ({ id, fields })), whole: { totals: [{ verdict, data: totals }] } }));
