// The token a start_run answer hands the model (R01 R[16]) and what the Hub remembers of it. Only the digest of a token is stored
// (records/principals.ts); its value lives here, in process memory, for two things: a later start_run of the same caller is handed the
// same token while it lasts, and a request body that quotes one of them is refused (mcp.ts, components.ts). Never in a record, a log
// line, a run record or an administrator note.
import type { Principal } from '../records/api.ts';
import type { ServerDeps } from './api.ts';
import { describeError } from './notes.ts';

export interface HandedToken {
  token: string;
  expires_at: string;
}

/** What the call a token is wanted for says of itself: the caller, the token the call came with, and where a failure is told. */
export interface HandOut {
  principal: Principal;
  /** The access token the call came with and its registered client; absent for a call that came with none of the Hub's own (the bot host's credential). */
  context: { token?: { id: string; client: string | null; model: boolean }; adminNote(reason: string): void };
}

type Remembered = Pick<ServerDeps, 'records' | 'now'>;
type Outcome = { handed: HandedToken | null; failure?: string };

/** A token handed out is handed again to the same caller while it has more than this left. */
export const CLIENT_TOKEN_REUSE_MS = 2 * 60 * 60 * 1000;

interface Memory {
  /** Account, then the id of the token the call came with: what was handed for calls made with it. */
  handed: Map<string, Map<string, HandedToken>>;
  /** The issuance under way for an account and a calling token, shared by the calls that arrive meanwhile. */
  issuing: Map<string, Promise<Outcome>>;
}
/** One memory for each store of principals, so that a Hub (or a test) that is replaced does not hand out another's tokens. */
const MEMORIES = new WeakMap<object, Memory>();
const memoryOf = (principals: object): Memory => {
  let memory = MEMORIES.get(principals);
  if (memory === undefined) MEMORIES.set(principals, (memory = { handed: new Map(), issuing: new Map() }));
  return memory;
};
const nowOf = (deps: Pick<ServerDeps, 'now'>): number => (deps.now?.() ?? new Date()).getTime();

/**
 * The member's own short-lived token for the model (R01 R[16]), so that a client which does not expand %HUB_TOKEN% for a command can
 * still run the local tools: never for a call that came with such a token or with none, and the same one again while it lasts and
 * is live. Calls of one caller and one calling token that arrive together share one issuance. It never throws: when no token can be
 * issued or checked the answer is the caller's start_run without one, and the administrator's note says why (never a token).
 */
export async function clientTokenFor(deps: Remembered, call: HandOut): Promise<HandedToken | null> {
  const caller = call.context.token;
  const principals = deps.records.principals;
  if (caller === undefined || caller.model || principals.issueModelToken === undefined || principals.tokenIsLive === undefined) return null;
  const memory = memoryOf(principals);
  const key = call.principal.id + '\0' + caller.id;
  let work = memory.issuing.get(key);
  if (work === undefined) {
    work = handOut(deps, memory, call.principal, caller).finally(() => memory.issuing.delete(key));
    memory.issuing.set(key, work);
  }
  const outcome = await work;
  if (outcome.failure !== undefined) call.context.adminNote(`start_run: no client token was issued: ${outcome.failure}`.slice(0, 1000));
  return outcome.handed;
}

async function handOut(deps: Remembered, memory: Memory, principal: Principal, caller: { id: string; client: string | null }): Promise<Outcome> {
  const principals = deps.records.principals;
  try {
    const now = nowOf(deps);
    for (const [account, byToken] of memory.handed) {
      for (const [id, kept] of byToken) if (Date.parse(kept.expires_at) <= now) byToken.delete(id);
      if (byToken.size === 0) memory.handed.delete(account);
    }
    const kept = memory.handed.get(principal.id)?.get(caller.id);
    // A revoked token is not handed again; the check only reads, so that it does not look like the holder's own use of the token.
    if (kept !== undefined && Date.parse(kept.expires_at) - now > CLIENT_TOKEN_REUSE_MS && (await principals.tokenIsLive!(`Bearer ${kept.token}`))) return { handed: kept };
    const issued = await principals.issueModelToken!(principal, caller.client, caller.id);
    if (issued.expires_at === undefined) return { handed: null, failure: 'the token issued has no end' };
    const handed = { token: issued.token, expires_at: issued.expires_at };
    let byToken = memory.handed.get(principal.id);
    if (byToken === undefined) memory.handed.set(principal.id, (byToken = new Map()));
    byToken.set(caller.id, handed);
    return { handed };
  } catch (error) {
    return { handed: null, failure: describeError(error) };
  }
}

/**
 * Whether `text` quotes a token the Hub handed `principal` for the model that is live now. A model that holds one can write it into
 * what it sends, and a submission is stored as received in records that are never rewritten, so a request that quotes one is refused
 * like one that quotes the token it was made with (token-echo.ts). A token that has been revoked meanwhile is harmless and passes;
 * when the table cannot be asked, a quoted token counts as live. Only what this process handed out is known: after a restart a
 * token handed before it is not recognised, because the Hub keeps nothing but digests.
 */
export async function quotesHandedToken(deps: Remembered, principal: Principal, text: string): Promise<boolean> {
  const principals = deps.records.principals;
  const mine = MEMORIES.get(principals)?.handed.get(principal.id);
  if (mine === undefined) return false;
  const now = nowOf(deps);
  for (const kept of [...mine.values()]) {
    if (Date.parse(kept.expires_at) <= now || !text.includes(kept.token)) continue;
    try {
      if (principals.tokenIsLive !== undefined && !(await principals.tokenIsLive(`Bearer ${kept.token}`))) continue;
    } catch {
      // cannot tell whether it is live: a quoted token is refused
    }
    return true;
  }
  return false;
}
