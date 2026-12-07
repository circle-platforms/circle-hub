// One-time codes for binding a chat-platform account without a scan-login application (decision 226). A signed-in member
// takes a code on his personal settings and sends it to the chat bot; the channel door finds whose code it is and binds the
// sender to that account. The codes live in this process only: a restart voids the unused ones and the member takes another.
// A code is never written to a record, a log or a call log.
import { randomInt } from 'node:crypto';
import type { Principal } from '../records/api.ts';

/** How long a code stays valid. */
export const BIND_CODE_TTL_MS = 5 * 60_000;
/** A code: six ASCII digits. */
export const BIND_CODE = /^[0-9]{6}$/;
/** Wrong codes one sender may send within the window; after that no code of his is checked until the window ends. */
export const BIND_CODE_MAX_FAILURES = 5;
export const BIND_CODE_FAILURE_WINDOW_MS = 10 * 60_000;
/** Codes waiting at most, all members together. */
const MAX_PENDING = 1000;

interface Pending {
  code: string;
  principal: Principal;
  expires: number;
}

export interface IssuedBindCode {
  code: string;
  expires: Date;
}

export class BindCodes {
  readonly #now: () => Date;
  readonly #byCode = new Map<string, Pending>();
  readonly #byMember = new Map<string, Pending>();
  readonly #failures = new Map<string, { count: number; since: number }>();

  constructor(options: { now?: () => Date } = {}) {
    this.#now = options.now ?? (() => new Date());
  }

  #sweep(now: number): void {
    for (const [code, item] of this.#byCode) {
      if (item.expires > now) continue;
      this.#byCode.delete(code);
      if (this.#byMember.get(item.principal.id) === item) this.#byMember.delete(item.principal.id);
    }
    for (const [sender, failure] of this.#failures) if (now - failure.since >= BIND_CODE_FAILURE_WINDOW_MS) this.#failures.delete(sender);
  }

  /** A new code for the member; his earlier code is void. Null when MAX_PENDING codes are waiting. */
  issue(principal: Principal): IssuedBindCode | null {
    const now = this.#now().getTime();
    this.#sweep(now);
    this.drop(principal.id);
    if (this.#byCode.size >= MAX_PENDING) return null;
    let code: string;
    do code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    while (this.#byCode.has(code));
    const item: Pending = { code, principal, expires: now + BIND_CODE_TTL_MS };
    this.#byCode.set(code, item);
    this.#byMember.set(principal.id, item);
    return { code, expires: new Date(item.expires) };
  }

  /** The member's code that still waits, for his page. */
  pending(memberId: string): IssuedBindCode | null {
    const item = this.#byMember.get(memberId);
    return item !== undefined && item.expires > this.#now().getTime() ? { code: item.code, expires: new Date(item.expires) } : null;
  }

  /**
   * The account whose code a sender sent, the code used up; null for a code that is wrong or expired, and for every code of a
   * sender with BIND_CODE_MAX_FAILURES wrong ones in the window. `sender` names the sender under the channel's issuer.
   */
  take(sender: string, code: string): Principal | null {
    const now = this.#now().getTime();
    this.#sweep(now);
    const failure = this.#failures.get(sender);
    if (failure !== undefined && failure.count >= BIND_CODE_MAX_FAILURES) return null;
    const item = BIND_CODE.test(code) ? this.#byCode.get(code) : undefined;
    if (item === undefined || item.expires <= now) {
      this.#failures.set(sender, failure === undefined ? { count: 1, since: now } : { count: failure.count + 1, since: failure.since });
      return null;
    }
    this.#byCode.delete(code);
    this.#byMember.delete(item.principal.id);
    this.#failures.delete(sender);
    return item.principal;
  }

  /** Voids the member's waiting code, if any. */
  drop(memberId: string): void {
    const item = this.#byMember.get(memberId);
    if (item === undefined) return;
    this.#byMember.delete(memberId);
    this.#byCode.delete(item.code);
  }
}

const ASSEMBLIES = new WeakMap<object, BindCodes>();

/**
 * The one store of an assembly. In a deployment the console that issues a code and the channel door that takes it are one app;
 * an assembly that runs two apps over the same dependencies (a test's console beside its Hub) shares the store all the same.
 */
export function bindCodesOf(deps: object, now?: () => Date): BindCodes {
  let store = ASSEMBLIES.get(deps);
  if (store === undefined) {
    store = new BindCodes(now === undefined ? {} : { now });
    ASSEMBLIES.set(deps, store);
  }
  return store;
}
