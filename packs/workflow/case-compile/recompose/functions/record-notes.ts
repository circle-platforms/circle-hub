import { isIP } from 'node:net';
import { authorTexts, quotedFrom } from './branch-notes.ts';
import { isRecord } from './text.ts';

type Row = { [key: string]: any };
const list = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRecord) as Row[] : []);

/** The addresses of a text that can stand for a host: no mask, no loopback and none of the unspecified ones. A sentence sets no blank between an address and its next word. */
function hostAddresses(text: string): string[] {
  return text.split(/[^0-9A-Za-z.:_-]+/).map((token) => token.replace(/^((?:\d{1,3}\.){3}\d{1,3})(?::\d*|\.)$/, '$1').toLowerCase())
    .filter((token) => isIP(token) !== 0 && !/^(?:0|127|255)\./.test(token) && token !== '::' && token !== '::1');
}

/**
 * What the check takes and what cannot reach the plan all the same. The recomposer is told, and the record stays accepted: records that were accepted before are
 * handed in again when a pack is published anew.
 */
export function recordNotes(file: Row, item: Row): Array<{ at: string; message: string }> {
  const notes: Array<{ at: string; message: string }> = [];
  for (const [i, row] of list(file.open_issues).entries()) if (row.specification_unsupported === true && row.source_ref === undefined && row.quote === undefined) {
    const at = `open_issues[${i}]`;
    notes.push({ at, message: `${at} has specification_unsupported without source_ref and quote. The mark counts only with the reference of the specification and the sentence of it that says so` });
  }
  for (const [i, row] of list(file.preconditions).entries()) {
    const at = `preconditions[${i}]`, state = row.adjudication_state ?? row.state;
    if ((state ?? 'settled') === 'settled' && row.quote === undefined) notes.push({ at, message: `${at} ${state === undefined ? 'has no adjudication_state, is taken as settled,' : 'is settled'} and has no quote: the writer of the plan gets its summary as your own words, not as those of a source` });
  }
  // Places without a sentence are refused (recompose-check.ts). A row with a sentence of the case that says otherwise has that for an auditor.
  for (const [i, row] of list(file.branch_conditions).entries()) if (row.replaced_by === undefined && !(row.quote === undefined && row.source_refs?.length) && !quotedFrom(row, item.fields?.source_ref).length) {
    const at = `branch_conditions[${i}]`;
    notes.push({ at, message: `${at} has no quote from the manual, the command tree or a specification: the writer of the plan gets its summary as your own words, and whoever audits the plan gets nothing of this row` });
  }
  const own = new Set(hostAddresses(authorTexts(item.fields).join('\n')));
  for (const [i, row] of list(file.adapted).entries()) for (const [j, line] of (Array.isArray(row.commands) ? row.commands : []).entries()) {
    const at = `adapted[${i}].commands[${j}]`, foreign = typeof line === 'string' ? [...new Set(hostAddresses(line))].filter((address) => !own.has(address)) : [];
    if (foreign.length) notes.push({ at, message: `${at} has ${foreign.join(' and ')}, which the author did not write. An address of the test environment comes in when the plan is written: a command that needs one is left out here and named, with what it needs, in a missing_prerequisite row of preconditions` });
  }
  return notes;
}
