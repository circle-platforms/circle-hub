// The open points of a recomposition record (open_issues), as its readers get them. The sentences of the model, the words of a source that the check of the record
// compared (recompose-check.ts), and what only the author can settle are kept apart.
import FORMAT from '../tables/recompose-format.json' with { type: 'json' };
import { isRecord } from './text.ts';

type Issue = Record<string, unknown>;
const said = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const rows = (value: unknown): Issue[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const within = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);

/**
 * What only the author can settle: two of his sentences that exclude each other, or what he expects and a sentence of the specification that says otherwise. The words are theirs and were compared with the
 * sources when the record was checked; that they exclude each other is the judgment of the model. They go into the closing reply and into no file of the delivery.
 */
export type AuthorContradiction = { sentences: readonly [string, string] } | { expected: string; specification: string };
const sentencesOf = (issue: Issue): string[] => (Array.isArray(issue.contradicting_sentences) ? issue.contradicting_sentences.map(said).filter(Boolean) : []);
export function contradictionsOf(record: unknown): AuthorContradiction[] {
  const expectations = rows(within(within(record, 'traceability'), 'source_atoms')).filter((atom) => atom.kind === 'expectation');
  return rows(within(record, 'open_issues')).flatMap((issue): AuthorContradiction[] => {
    const [first, second] = sentencesOf(issue), specification = said(issue.quote);
    // A specification says otherwise than the author expects. A row that names no expected result, or a step, is about the one that the record is made for.
    const expected = said(expectations.find((atom) => atom.id === issue.atom)?.text) || said(within(within(within(record, 'expected_results'), 'statement'), 'text'));
    return [
      ...(first && second ? [{ sentences: [first, second] as const }] : []),
      // A function that the specification excludes is no question to the author: the case runs, and unsupported.ts settles it by what the device says.
      ...(specification && expected && issue.specification_unsupported !== true ? [{ expected, specification }] : []),
    ];
  });
}
/** What the closing reply asks the author, a line for each with the number of the test case and the words of both sides; nothing where there is nothing to ask. */
export function authorQuestions(contradictions: Readonly<Record<string, readonly AuthorContradiction[]>>): string[] {
  const words = (text: string): string => `“${text.replace(/\s+/g, ' ')}”`, asked = Object.entries(contradictions).filter(([, rows]) => rows.length);
  return asked.length ? [`有 ${asked.length} 条用例的原话互相矛盾，或者和规格书不一致（模型的判断，未经确认），请作者确认以哪一句为准：`,
    ...asked.flatMap(([autoid, rows]) => rows.map((one) => `- ${autoid}：${'sentences' in one ? `用例的${one.sentences.map(words).join('和')}互相排斥` : `用例写${words(one.expected)}，规格书写${words(one.specification)}`}`))] : [];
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
