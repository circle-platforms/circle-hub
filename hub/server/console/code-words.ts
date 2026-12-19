// A registered code in the Hub's own words. What a workflow's code means only the workflow says, so it has none here.
import { CORE_VIOLATION_CODES, PROTOCOL_CODES } from '../../../contracts/generated/protocol.ts';
import { REASON, uiLabelOf, type Reason } from '../../../contracts/generated/vocabulary.ts';

const REGISTERED: Readonly<Record<string, { when: string }>> = { ...PROTOCOL_CODES, ...CORE_VIOLATION_CODES };

export function codeWords(code: string): string | null {
  if ((REASON as readonly string[]).includes(code)) return uiLabelOf('reason', code as Reason);
  // The registered text without its references into the model, up to its first clause.
  return Object.hasOwn(REGISTERED, code) ? REGISTERED[code].when.replace(/（[^（）]*）/g, '').split('；')[0] : null;
}

export const WORKFLOW_REFUSED = '不满足工作流的要求';
