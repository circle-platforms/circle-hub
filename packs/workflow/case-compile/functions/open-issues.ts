// The open points of a recomposition record (open_issues), as its readers get them. The sentences of the model, the words of a source that the check of the record
// compared (recompose-check.ts), and what only the author can settle are kept apart.
import FORMAT from '../tables/recompose-format.json' with { type: 'json' };
import { isRecord } from './text.ts';

type Issue = Record<string, unknown>;
const said = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
export const openIssuesOf = (record: unknown): Issue[] => (isRecord(record) && Array.isArray(record.open_issues) ? record.open_issues.filter(isRecord) : []);

/**
 * What only the author can settle: two of his sentences that exclude each other, or a sentence of his and one of the specification that says otherwise. The words
 * are theirs and were compared with the sources when the record was checked; that they exclude each other is the judgment of the model, and `reason` is its own.
 */
export interface AuthorContradiction { sentences: readonly string[]; specification?: string; reason: string }
const sentencesOf = (issue: Issue): string[] => (Array.isArray(issue.contradicting_sentences) ? issue.contradicting_sentences.map(said).filter(Boolean) : []);
export function contradictionsOf(record: unknown): AuthorContradiction[] {
  const atoms = isRecord(record) && isRecord(record.traceability) && Array.isArray(record.traceability.source_atoms) ? record.traceability.source_atoms.filter(isRecord) : [];
  return openIssuesOf(record).flatMap((issue) => {
    const sentences = sentencesOf(issue), specification = said(issue.quote), reason = said(issue.missing);
    return [
      ...(sentences.length < 2 ? [] : [{ sentences, reason }]),
      // A function that the specification excludes is no question to the author: the case runs, and unsupported.ts settles it by what the device says.
      ...(!specification || issue.specification_unsupported === true ? [] : [{ sentences: [said(atoms.find((atom) => atom.id === issue.atom)?.text)].filter(Boolean), specification, reason }]),
    ];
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
