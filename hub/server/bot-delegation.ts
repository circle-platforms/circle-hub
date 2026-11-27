// Ephemeral, signed member-scoped MCP delegation credentials passed to remote-bot over the local Unix socket (17-2).
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Principal, Principals } from '../records/api.ts';
import type { TokenScope } from '../../contracts/generated/vocabulary.ts';

const DELEGATION_PREFIX = 'cbd_';
const DEFAULT_TTL_MS = 15 * 60 * 1000;
const USER_ID = /^usr_[0-9a-z]{26}$/;
const TOKEN_PATTERN = /\bcbd_[A-Za-z0-9_-]+\.[0-9a-f]{64}\b/g;

export interface BotDelegationManager {
  mint(memberId: string): string;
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

export function createBotDelegationManager(
  principals: Pick<Principals, 'get'>,
  options: { now?: () => Date; secret?: Buffer; ttlMs?: number } = {},
): BotDelegationManager {
  const secret = options.secret ? Buffer.from(options.secret) : randomBytes(32);
  const now = options.now ?? (() => new Date());
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;

  const sign = (payloadB64u: string): string =>
    createHmac('sha256', secret).update(payloadB64u).digest('hex');

  return {
    mint(memberId: string): string {
      if (!USER_ID.test(memberId)) throw new TypeError('invalid member id for delegation');
      const exp = now().getTime() + ttlMs;
      const nonce = randomBytes(12).toString('base64url');
      const payload = Buffer.from(JSON.stringify({ sub: memberId, exp, jti: nonce }), 'utf8').toString('base64url');
      return `${DELEGATION_PREFIX}${payload}.${sign(payload)}`;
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
