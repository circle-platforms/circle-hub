// W3C Trace Context and the client session header (B08 F[1], F[3]). The trace id comes from a valid `traceparent` (the
// header, or `_meta.traceparent` of an MCP request), else a new random one; the session id is what the client declares in Circle-Session-Id, kept as its digest when it is not short
// printable ASCII (the same rule as the call log, so a run's session and its call-log lines agree).
import { createHash, randomBytes } from 'node:crypto';

/** version-traceid-parentid-flags, then (for a future version only) more fields after a dash. */
const TRACEPARENT = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})(-.*)?$/;
const SESSION = /^[\x21-\x7e]{1,200}$/;

function single(header: string | string[] | undefined): string | undefined {
  if (Array.isArray(header)) return header.length === 1 ? header[0] : undefined;
  return header;
}

/** The ids of a valid traceparent value, or null (absent, repeated, malformed, version ff, all-zero ids). */
export function traceContextFrom(header: string | string[] | undefined): { traceId: string; parentSpanId: string } | null {
  const value = single(header);
  if (typeof value !== 'string' || value.length > 512) return null;
  const match = TRACEPARENT.exec(value);
  if (match === null) return null;
  const [, version, traceId, parentId, , rest] = match;
  if (version === 'ff') return null;
  if (version === '00' && rest !== undefined) return null;
  if (/^0+$/.test(traceId) || /^0+$/.test(parentId)) return null;
  return { traceId, parentSpanId: parentId };
}

/** The trace id of a valid traceparent header, or null. */
export function traceIdFrom(header: string | string[] | undefined): string | null {
  return traceContextFrom(header)?.traceId ?? null;
}

/** A new W3C trace id: 16 random bytes in lowercase hex, never all zero. */
export function newTraceId(): string {
  for (;;) {
    const id = randomBytes(16).toString('hex');
    if (!/^0+$/.test(id)) return id;
  }
}

/**
 * Whether a Prefer header asks for a minimal return (`return=minimal`, RFC 7240). Other preferences and their parameters are passed
 * over, and of a preference that is given more than once the first counts (section 2 of the RFC).
 */
export function prefersMinimalReturn(header: string | string[] | undefined): boolean {
  const value = Array.isArray(header) ? header.join(',') : header ?? '';
  const first = value.split(',').map((preference) => (preference.split(';')[0] ?? '').trim()).find((preference) => /^return\s*=/i.test(preference));
  return first !== undefined && /^return\s*=\s*"?minimal"?$/i.test(first);
}

/**
 * The session a request is logged under: the client's own id, else the connection the Hub opened for it at initialize, which every MCP
 * client sends back. A client that connects again in one conversation gets another connection, so a connection never stands for the
 * session of a run, by which the independence of a judgment is told.
 */
export const CONNECTION_SESSION = 'mcp:';
export function requestSession(client: string | null, connection: string | null): string | null {
  return client ?? (connection === null ? null : CONNECTION_SESSION + connection);
}

/** The client session id of a Circle-Session-Id header: null when absent or empty, `sha256:<hex>` when not short printable ASCII. */
export function sessionIdOf(header: string | string[] | undefined): string | null {
  const value = Array.isArray(header) ? header.join(', ') : header;
  if (value === undefined || value === '') return null;
  return SESSION.test(value) ? value : `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`;
}
