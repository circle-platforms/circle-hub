// The caller's own Hub token written into the body of its request (issue #105). The bearer token is known only while the
// request is authenticated; a body that holds it is refused before anything in it is handled or stored, and the answer does
// not echo it. A token the Hub handed the caller for the model (R01 R[16]) is the caller's own as well: a model that holds one can
// write it into what it submits, which is stored as received in records that are never rewritten, so a body that quotes a live one
// is refused the same way. Credentials in the output are otherwise the credential scan's business, not this check's.
import type { Principal } from '../records/api.ts';
import type { ServerDeps } from './api.ts';
import { quotesHandedToken } from './model-token.ts';
const BEARER = /^Bearer[ \t]+([A-Za-z0-9_-]{43})[ \t]*$/i;

/** What the call log says of a request refused for quoting the token it was made with. */
export const OWN_TOKEN_QUOTED = "the request body held the caller's own Hub token; nothing in it was handled or stored";
/** What it says of a request refused for quoting a token the Hub handed the caller for the model. */
export const HANDED_TOKEN_QUOTED = 'the request body held a token the Hub handed the caller for the model; nothing in it was handled or stored';

/** The token of a well-formed authorization header, or null. */
export function bearerToken(authorization: unknown): string | null {
  return typeof authorization === 'string' ? BEARER.exec(authorization)?.[1] ?? null : null;
}

/** Why a request body is refused for quoting a token of the caller's (for the call log, never the token), or null when it quotes none. */
export async function quotedToken(deps: Pick<ServerDeps, 'records' | 'now'>, principal: Principal, authorization: unknown, text: string): Promise<string | null> {
  const own = bearerToken(authorization);
  if (own !== null && text.includes(own)) return OWN_TOKEN_QUOTED;
  return (await quotesHandedToken(deps, principal, text)) ? HANDED_TOKEN_QUOTED : null;
}
