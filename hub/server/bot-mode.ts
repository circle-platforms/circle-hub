// The approval mode of a conversation is the member's setting and the Hub keeps it (bot_conversation_states.mode). The host works with the
// mode it was told, and after it was away or restarted it says its own default in every answer; so what the host reports never replaces
// what the member set (PgBotStore.recordHostState), the next send tells the host (personal-bot.ts), and what the member reads about a
// conversation is what the Hub keeps. These two functions are the last part: which conversations an answer of the host speaks about,
// and the answer with the Hub's mode in place of the host's.
import type { BotApprovalMode } from '../../contracts/src/bot.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

const idOf = (value: unknown): string | null => (typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null);

/** The conversations an answer of the host speaks about: the one it names (`conversation`) and the entries of a list (`conversations[].conversation_id`). */
export function conversationsIn(body: unknown): string[] {
  if (!isRecord(body)) return [];
  const named = [idOf(body.conversation)];
  if (Array.isArray(body.conversations)) for (const entry of body.conversations) named.push(isRecord(entry) ? idOf(entry.conversation_id) : null);
  return [...new Set(named.filter((id): id is string => id !== null))];
}

/**
 * The answer with, for each conversation the Hub keeps a mode for, that mode in place of whatever the host said (or left out); an answer
 * about a conversation the Hub keeps nothing for is left as the host gave it.
 */
export function withKeptModes(body: unknown, modes: ReadonlyMap<string, BotApprovalMode>): unknown {
  if (!isRecord(body) || modes.size === 0) return body;
  const kept = <T extends Record<string, unknown>>(item: T, id: unknown): T => {
    const mode = modes.get(idOf(id) ?? '');
    return mode === undefined ? item : { ...item, mode };
  };
  const answer = kept(body, body.conversation);
  if (!Array.isArray(body.conversations)) return answer;
  return { ...answer, conversations: body.conversations.map((entry: unknown) => (isRecord(entry) ? kept(entry, entry.conversation_id) : entry)) };
}
