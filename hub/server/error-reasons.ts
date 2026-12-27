import { callErrorCategory } from '../../contracts/generated/protocol.ts';
import type { CallErrorCategory } from '../../contracts/generated/vocabulary.ts';

export type { CallErrorCategory };
export function isPackScopedCode(code: string): boolean { return /^[a-z][a-z0-9-]{0,40}\.[A-Za-z0-9_.:-]+$/.test(code) && !code.startsWith('core.'); }
/** The category of a refused call; null for a conclusion about what was handed in, and for what is not available to the caller, which is told apart from nothing. */
export function callErrorCategoryOf(code: string, packageInvocation = false): CallErrorCategory | null {
  return code === 'SOURCE_UNAVAILABLE' ? null : callErrorCategory(code, packageInvocation);
}
