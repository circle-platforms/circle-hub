import { commandTokens } from './generated/skills/command-tools/command-check/grammar.ts';
import { addressKey, parseInterface } from './manifest.ts';

const WHOLE_URL = /^(https?:\/\/)(\[[^\]]+\]|[^\/?#:]+)(:\d+)?(\/.*)?$/;

/** Address of one command token that is itself address/prefix. The prefix stays on the token; only the address is confirmed. */
function cidrAddress(token: string): string | null {
  for (const family of ['ipv4', 'ipv6'] as const) {
    const parsed = parseInterface(family, token);
    if (parsed) return parsed.address;
  }
  return null;
}

/** Host of one command token that is itself an http(s) URL. A URL inside a larger token is not a host. */
function wholeUrlHost(token: string): string | null {
  const match = WHOLE_URL.exec(token);
  if (!match) return null;
  let url: URL;
  try { url = new URL(token); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  let host = match[2] ?? '';
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  const parsed = url.hostname.startsWith('[') && url.hostname.endsWith(']') ? url.hostname.slice(1, -1) : url.hostname;
  if (parsed !== host) return null;
  return addressKey(host) ? host : null;
}

/** Addresses at a confirmed command position. The lexer is the shared command tokenizer; prose is not scanned. */
export function confirmedAddresses(text: string): string[] {
  const tokens = commandTokens(text);
  if (!tokens) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const host = wholeUrlHost(token.value);
    const value = host ?? (token.value.includes('://') ? null : addressKey(token.value) ? token.value : cidrAddress(token.value));
    if (!value) continue;
    const key = addressKey(value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    found.push(value);
  }
  return found;
}

export function sameAddress(left: string, right: string): boolean {
  const a = addressKey(left), b = addressKey(right);
  return a !== null && a === b;
}

/** The target is at a confirmed position and the source is not still at one. A remaining source means the mapping was not applied everywhere. */
export function replacementApplied(texts: readonly string[], from: string, to: string): boolean {
  const positions = texts.flatMap(confirmedAddresses);
  return positions.some((value) => sameAddress(value, to)) && !positions.some((value) => sameAddress(value, from));
}

const EXECUTABLE = /^(?:steps\/\d+|blocks\/\d+\/call|manual_cleanup_blocks)\/(?:args\/\d+|keywords\/[^/]+)$/;

function parameterText(data: { steps?: unknown; blocks?: unknown; manual_cleanup_blocks?: unknown }, slot: string): string | null {
  const parts = slot.replace(/#\d+$/, '').split('/').filter((part) => part.length > 0);
  if (!EXECUTABLE.test(parts.join('/'))) return null;
  let cur: unknown = data;
  for (const part of parts) {
    if (Array.isArray(cur)) { if (!/^\d+$/.test(part)) return null; cur = cur[Number(part)]; }
    else if (cur && typeof cur === 'object' && Object.hasOwn(cur, part)) cur = (cur as Record<string, unknown>)[part];
    else return null;
  }
  return typeof cur === 'string' ? cur : null;
}

/** The rebinding slot names an executable parameter whose confirmed address is `to`. Any other slot is not a use. */
export function parameterConfirms(data: { steps?: unknown; blocks?: unknown; manual_cleanup_blocks?: unknown }, slot: string, to: string): boolean {
  const text = parameterText(data, slot);
  return text !== null && confirmedAddresses(text).some((value) => sameAddress(value, to));
}

export function executableParameterTexts(data: { steps?: unknown; blocks?: unknown }): string[] {
  const texts: string[] = [];
  const takeCall = (call: unknown) => {
    if (!call || typeof call !== 'object') return;
    const record = call as { args?: unknown; keywords?: unknown };
    if (Array.isArray(record.args)) for (const arg of record.args) if (typeof arg === 'string') texts.push(arg);
    if (record.keywords && typeof record.keywords === 'object') for (const value of Object.values(record.keywords as Record<string, unknown>)) if (typeof value === 'string') texts.push(value);
  };
  if (Array.isArray(data.steps)) for (const step of data.steps) takeCall(step);
  if (Array.isArray(data.blocks)) for (const block of data.blocks) {
    if (block && typeof block === 'object') takeCall((block as { call?: unknown }).call);
  }
  return texts;
}
