// Ephemeral, signed member-scoped MCP delegation credentials passed to remote-bot over the local Unix socket (17-2), with the
// address they are used at, and the renewal of one while a request of the member that it serves is still queued or running.
import { createHmac, randomBytes, timingSafeEqual, X509Certificate } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Principal, Principals } from '../records/api.ts';
import type { TokenScope } from '../../contracts/generated/vocabulary.ts';

const DELEGATION_PREFIX = 'cbd_';
const DEFAULT_TTL_MS = 15 * 60 * 1000;
/** How long after a member's own last call the Hub still renews his credential, for a request that runs on while he is away. */
export const DEFAULT_RENEWAL_CAP_MS = 24 * 60 * 60 * 1000;
const USER_ID = /^usr_[0-9a-z]{26}$/;
const TOKEN_PATTERN = /\bcbd_[A-Za-z0-9_-]+\.[0-9a-f]{64}\b/g;

/**
 * Where the bot host uses a delegated credential. The host runs on the Hub's machine and is started knowing nothing of the Hub, so
 * the address travels with the credential and the host never guesses one for a member's credential.
 */
export interface BotHostEndpoint {
  /** This Hub's MCP endpoint as the request that caused the call reached the Hub: the origin OAuth uses as issuer, then `/mcp`. */
  url: string;
  /**
   * SHA-256 of the certificate the Hub itself serves at `url`, 64 lowercase hex digits (people read the same bytes as AA:BB:...
   * on the console pages). Present only when `url` was reached on the Hub's own HTTPS listener: a request that came through a
   * proxy or over plain HTTP meets no certificate of the Hub's to hold the host to.
   */
  certificateSha256?: string;
}

/** What the bot host is given to act as one member: the delegated token and where it is used. */
export interface BotHostCredential extends BotHostEndpoint {
  token: string;
}

/** Whether this is the form of a member's id the Hub gives; what the host names as a member is checked against it before anything is minted. */
export const isMemberId = (value: unknown): value is string => typeof value === 'string' && USER_ID.test(value);

export interface BotDelegationManager {
  mint(memberId: string): string;
  /**
   * The credential the host acts as `memberId` with, and where. Null, with no token minted, when the Hub has no address of its
   * own to give for this request: a token without an address is of no use to the host. A credential given is a call of the
   * member: the time of it is kept, and the renewal of his credential is measured from the latest.
   */
  credentialFor(request: IncomingMessage, memberId: string): BotHostCredential | null;
  /** How often the credential of a member whose request runs is renewed: a third of its life, so two renewals may fail and it still holds. */
  readonly renewEveryMs: number;
  /**
   * A new token for a member whose request is queued or running on the host, with no call of his and no address: the host
   * keeps the address his last call brought. Null, and the chain of renewals ends, when no call of his is known to this
   * process (it started after it: the signing secret and this record are made at start) or when more than the cap has gone by
   * since the latest. A renewal is not a call of his, so renewing never moves the time the cap is measured from.
   */
  renewalFor(memberId: string): string | null;
  verify(authorization: string | null | undefined): Promise<{
    principal: Principal;
    token_id: null;
    client_id: string;
    scope: readonly TokenScope[];
  } | null>;
}

export function redactDelegationTokens(text: string): string {
  return text.replace(TOKEN_PATTERN, '[REDACTED]');
}

/** The SHA-256 of a PEM certificate as 64 lowercase hex digits, or null when it cannot be read. */
export function certificateSha256Of(pem: string): string | null {
  try {
    return new X509Certificate(pem).fingerprint256.replaceAll(':', '').toLowerCase();
  } catch {
    return null;
  }
}

export function createBotDelegationManager(
  principals: Pick<Principals, 'get'>,
  options: {
    now?: () => Date;
    secret?: Buffer;
    ttlMs?: number;
    /** How long after the own last call of a member his credential is still renewed; twenty-four hours by default. */
    renewalCapMs?: number;
    /** The Hub's own address for a request (see BotHostEndpoint); null when the request did not reach one of the Hub's own origins. */
    endpoint?: (request: IncomingMessage) => BotHostEndpoint | null;
  } = {},
): BotDelegationManager {
  const secret = options.secret ? Buffer.from(options.secret) : randomBytes(32);
  const now = options.now ?? (() => new Date());
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const renewalCapMs = options.renewalCapMs ?? DEFAULT_RENEWAL_CAP_MS;
  // A life that is no positive number would mint tokens that are never good, or a timer that never rests
  for (const [name, value] of [['ttlMs', ttlMs], ['renewalCapMs', renewalCapMs]] as const) {
    if (!Number.isFinite(value) || value <= 0) throw new TypeError(`invalid ${name} for delegation`);
  }
  /** The time of the latest call of each member that was given a credential: in memory only, as the secret is. */
  const lastCall = new Map<string, number>();

  const sign = (payloadB64u: string): string =>
    createHmac('sha256', secret).update(payloadB64u).digest('hex');

  const mint = (memberId: string): string => {
    if (!USER_ID.test(memberId)) throw new TypeError('invalid member id for delegation');
    const exp = now().getTime() + ttlMs;
    const nonce = randomBytes(12).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ sub: memberId, exp, jti: nonce }), 'utf8').toString('base64url');
    return `${DELEGATION_PREFIX}${payload}.${sign(payload)}`;
  };

  return {
    mint,

    credentialFor(request: IncomingMessage, memberId: string): BotHostCredential | null {
      const endpoint = options.endpoint?.(request) ?? null;
      if (endpoint === null) return null;
      const credential = { token: mint(memberId), ...endpoint };
      lastCall.set(memberId, now().getTime());
      return credential;
    },

    renewEveryMs: Math.max(1, Math.floor(ttlMs / 3)),

    renewalFor(memberId: string): string | null {
      const last = lastCall.get(memberId);
      if (last === undefined) return null;
      if (now().getTime() - last >= renewalCapMs) {
        lastCall.delete(memberId);
        return null;
      }
      return mint(memberId);
    },

    async verify(authorization: string | null | undefined) {
      if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) return null;
      const raw = authorization.slice('Bearer '.length);
      if (!raw.startsWith(DELEGATION_PREFIX)) return null;
      const rest = raw.slice(DELEGATION_PREFIX.length);
      const dot = rest.indexOf('.');
      if (dot <= 0 || rest.length - dot - 1 !== 64) return null;
      const payloadB64u = rest.slice(0, dot);
      const sigHex = rest.slice(dot + 1);
      if (!/^[A-Za-z0-9_-]+$/.test(payloadB64u) || !/^[0-9a-f]{64}$/.test(sigHex)) return null;
      const expected = Buffer.from(sign(payloadB64u), 'hex');
      const supplied = Buffer.from(sigHex, 'hex');
      if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(Buffer.from(payloadB64u, 'base64url').toString('utf8'));
      } catch {
        return null;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      const rec = parsed as { sub?: unknown; exp?: unknown };
      if (typeof rec.sub !== 'string' || !USER_ID.test(rec.sub) || typeof rec.exp !== 'number') return null;
      if (rec.exp <= now().getTime()) return null;
      const account = await principals.get(rec.sub);
      if (!account || account.disabled || account.deleted_at) return null;
      return {
        principal: { id: account.id, name: account.name, role: account.role },
        token_id: null,
        client_id: 'bot-host',
        scope: [],
      };
    },
  };
}
