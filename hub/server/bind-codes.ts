// Bind codes for a chat-platform sender (decision 230). When a person who is not bound writes to the chat bot, the adapter asks
// for a code for their sender id and tells it to them; they type it on their personal settings, signed in, and the sender is bound to
// their account. The codes live in this process only: a restart voids the unused ones and the person writes once more to get
// another. A code is never written to a record, a log or a call log.
import { randomInt } from 'node:crypto';

/** How long a code stays valid. */
export const BIND_CODE_TTL_MS = 10 * 60_000;
/** A code: six ASCII digits. */
export const BIND_CODE = /^[0-9]{6}$/;
/** Wrong codes one account may type within the window; after that no code from that account is checked until the window ends. */
export const BIND_CODE_MAX_FAILURES = 5;
export const BIND_CODE_FAILURE_WINDOW_MS = 10 * 60_000;
/** Codes waiting at most, all senders together. */
const MAX_PENDING = 1000;

/** The sender a code stands for, named under the channel's issuer. */
export interface BindTarget {
  issuer: string;
  subject: string;
}

interface Pending extends BindTarget {
  code: string;
  expires: number;
}

export interface IssuedBindCode {
  code: string;
  expires: Date;
}

export class BindCodes {
  readonly #now: () => Date;
  readonly #byCode = new Map<string, Pending>();
  readonly #bySender = new Map<string, Pending>();
  readonly #failures = new Map<string, { count: number; since: number }>();

  constructor(options: { now?: () => Date } = {}) {
    this.#now = options.now ?? (() => new Date());
  }

  #sweep(now: number): void {
    for (const [code, item] of this.#byCode) {
      if (item.expires > now) continue;
      this.#byCode.delete(code);
      const sender = senderKey(item);
      if (this.#bySender.get(sender) === item) this.#bySender.delete(sender);
    }
    for (const [member, failure] of this.#failures) if (now - failure.since >= BIND_CODE_FAILURE_WINDOW_MS) this.#failures.delete(member);
  }

  /** The code of a sender: the one that still waits for that sender, or a new one. Null when MAX_PENDING codes are waiting. */
  issue(target: BindTarget): IssuedBindCode | null {
    const now = this.#now().getTime();
    this.#sweep(now);
    const waiting = this.#bySender.get(senderKey(target));
    if (waiting !== undefined) return { code: waiting.code, expires: new Date(waiting.expires) };
    if (this.#byCode.size >= MAX_PENDING) return null;
    let code: string;
    do code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    while (this.#byCode.has(code));
    const item: Pending = { issuer: target.issuer, subject: target.subject, code, expires: now + BIND_CODE_TTL_MS };
    this.#byCode.set(code, item);
    this.#bySender.set(senderKey(item), item);
    return { code, expires: new Date(item.expires) };
  }

  /**
   * The sender whose code a signed-in member typed, the code used up; null for a code that is wrong or expired, and
   * 'limited' for any code of a member with BIND_CODE_MAX_FAILURES wrong ones in the window.
   */
  take(memberId: string, code: string): BindTarget | 'limited' | null {
    const now = this.#now().getTime();
    this.#sweep(now);
    const failure = this.#failures.get(memberId);
    if (failure !== undefined && failure.count >= BIND_CODE_MAX_FAILURES) return 'limited';
    const item = BIND_CODE.test(code) ? this.#byCode.get(code) : undefined;
    if (item === undefined || item.expires <= now) {
      this.#failures.set(memberId, failure === undefined ? { count: 1, since: now } : { count: failure.count + 1, since: failure.since });
      return null;
    }
    this.#byCode.delete(code);
    this.#bySender.delete(senderKey(item));
    this.#failures.delete(memberId);
    return { issuer: item.issuer, subject: item.subject };
  }
}

const senderKey = (target: BindTarget): string => JSON.stringify([target.issuer, target.subject]);

const ASSEMBLIES = new WeakMap<object, BindCodes>();

/**
 * The one store of an assembly. In a deployment the channel door that issues a code and the console that takes it are one
 * app; an assembly that runs two apps over the same dependencies (a test's console beside its Hub) shares the store all the same.
 */
export function bindCodesOf(deps: object, now?: () => Date): BindCodes {
  let store = ASSEMBLIES.get(deps);
  if (store === undefined) {
    store = new BindCodes(now === undefined ? {} : { now });
    ASSEMBLIES.set(deps, store);
  }
  return store;
}
