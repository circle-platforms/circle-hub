// The open points of a recomposition record (open_issues), as its readers get them. The sentences of the model, the words of a source that the check of the record
// compared (recompose-check.ts), and the sentences that do not agree are kept apart.
import FORMAT from '../tables/recompose-format.json' with { type: 'json' };
import { isRecord } from './text.ts';

type Issue = Record<string, unknown>;
const said = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const rows = (value: unknown): Issue[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const within = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);

const sentencesOf = (issue: Issue): string[] => (Array.isArray(issue.contradicting_sentences) ? issue.contradicting_sentences.map(said).filter(Boolean) : []);
/**
 * Two sentences that do not agree: two of the author, or what he expects and one of a specification. The words are theirs and were compared with the sources when the record was checked; that they do not agree is the judgment of the model.
 * `unsupported`: the specification says that it does not support the function under test. The report states them for the author, whatever became of the case, and nobody is asked which of them holds.
 */
export type Disagreement = { sentences: readonly [string, string] } | { expected: string; specification: string; unsupported?: true };
export function disagreementsOf(record: unknown): Disagreement[] {
  const expectations = rows(within(within(record, 'traceability'), 'source_atoms')).filter((atom) => atom.kind === 'expectation');
  return rows(within(record, 'open_issues')).flatMap((issue): Disagreement[] => {
    // A record made before recompose 1.5.12 can mark a function as not supported without the sentence that says so. Nothing had compared that mark with the specification.
    const [first, second] = sentencesOf(issue), specification = said(issue.source_ref) && said(issue.quote);
    // A row that names no expected result, or a step, is about the one that the record is made for. That is the first where the recomposer names none, and then nothing says which of them it is: all are given.
    const made = said(within(within(within(record, 'expected_results'), 'statement'), 'text')), all = expectations.map((atom) => said(atom.text)).filter(Boolean);
    const expected = said(expectations.find((atom) => atom.id === issue.atom)?.text) || (made && made !== all[0] ? made : all.join('\n')) || made;
    return [...(first && second ? [{ sentences: [first, second] as const }] : []), ...(specification && expected ? [{ expected, specification, ...(issue.specification_unsupported === true ? { unsupported: true as const } : {}) }] : [])];
  });
}
/** What the builder of the record fills in says nothing to the writer of the plan. */
const FILLED_IN = new Set(Object.values(FORMAT.open_issue).map((row) => row.next_action));
/** One open point for the writer of the plan: what nobody says, then what the recomposer concludes, each named as what it is. */
export function openIssueLine(issue: unknown): string {
  if (typeof issue === 'string') return issue;
  if (!isRecord(issue)) return '';
  const atom = said(issue.atom), next = said(issue.next_action), sentences = sentencesOf(issue), quote = said(issue.quote);
  const parts = [
    [said(issue.missing), said(issue.reason)].filter(Boolean).join('; note: '),
    ...(quote ? [`The recomposer judges that the specification ${issue.specification_unsupported === true ? 'does not support the function under test' : 'says otherwise than the author expects'}: “${quote}” (${said(issue.source_ref)}). The plan checks what the author expects`] : []),
    ...(said(issue.conclusion) ? [`The recomposer concludes, and no source says: ${said(issue.conclusion)}`] : []),
    ...(sentences.length > 1 ? [`The recomposer judges that these two sentences of the author exclude each other: ${sentences.map((one) => `“${one}”`).join(' and ')}. The plan checks one of them, and its text says which`] : []),
    ...(next && !FILLED_IN.has(next) ? [`next: ${next}`] : []),
  ].filter(Boolean);
  return parts.length ? `${atom ? `[atom ${atom}] ` : ''}${parts.join(' | ')}` : JSON.stringify(issue);
}
