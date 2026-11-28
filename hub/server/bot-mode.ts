// The approval mode of a conversation is the member's setting and the Hub keeps it (bot_conversation_states.mode). The host works with the
// mode it was told, and after it was away or restarted it says its own default in every answer; so what the host reports never replaces
// what the member set (PgBotStore.recordHostState), the next send tells the host (personal-bot.ts), and what the member reads about a
// conversation is what the Hub keeps. These functions are the last part: which conversations an answer of the host speaks about, and the
// answer with the Hub's mode in place of the host's. The same goes for his answer to a question the bot asked: the Hub keeps it, and where
// the host still says the question waits (it has not taken the answer), the answer with the question shows his answer beside it.
import type { BotApprovalMode } from '../../contracts/src/bot.ts';
import { interactionIdOf, type BotPendingAnswer } from '../records/api.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

const idOf = (value: unknown): string | null => (typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null);

/**
 * The conversation an answer of the host is about: the one it names (`conversation`). A host need not name it in an answer to a call that
 * named one (Circle's host does not in `history`): then the answer is about the conversation the call was about (`about`), as far as it
 * says something of a conversation at all (`says`), so that nothing is put into an answer that speaks of something else.
 */
const subjectOf = (body: Record<string, unknown>, about: string | null | undefined, says: boolean): string | null =>
  idOf(body.conversation) ?? (says ? idOf(about) : null);

/**
 * The conversations an answer of the host speaks about: the one it names (`conversation`), or the one the call was about (`about`) when
 * it names none and says a mode, and the entries of a list (`conversations[].conversation_id`).
 */
export function conversationsIn(body: unknown, about?: string | null): string[] {
  if (!isRecord(body)) return [];
  const named = [subjectOf(body, about, 'mode' in body)];
  if (Array.isArray(body.conversations)) for (const entry of body.conversations) named.push(isRecord(entry) ? idOf(entry.conversation_id) : null);
  return [...new Set(named.filter((id): id is string => id !== null))];
}

/**
 * The questions an answer of the host says a conversation waits on, as the conversation (lower case) and the id of the question: the
 * object that names the conversation (`conversation`, or `conversation_id` in an entry of a list; an answer that names none is about the
 * conversation the call was about, `about`) and carries `pending_interaction` with an id the Hub can read. Whatever else the answer
 * holds is not looked at.
 */
export function pendingIn(body: unknown, about?: string | null): Array<{ conversation_id: string; interaction_id: string }> {
  if (!isRecord(body)) return [];
  const found: Array<{ conversation_id: string; interaction_id: string }> = [];
  const look = (item: unknown, conversation: unknown): void => {
    if (!isRecord(item)) return;
    const id = idOf(conversation);
    const interaction = interactionIdOf(item.pending_interaction);
    if (id !== null && interaction !== null) found.push({ conversation_id: id, interaction_id: interaction });
  };
  look(body, subjectOf(body, about, true));
  if (Array.isArray(body.conversations)) for (const entry of body.conversations) look(entry, isRecord(entry) ? entry.conversation_id : null);
  return found;
}

/**
 * The answer with, in each object that reports a question as waiting and for which the member's answer is on record, that answer as
 * `pending_answer`: the host has not taken it, and he is told so with the question. The map is keyed by the conversation in lower case
 * (PgBotStore.answersTo); an answer is shown only beside the question it was given to. `about` is the conversation the call was about,
 * for an answer that names none.
 */
export function withKeptAnswers(body: unknown, answers: ReadonlyMap<string, BotPendingAnswer>, about?: string | null): unknown {
  if (!isRecord(body) || answers.size === 0) return body;
  const kept = <T extends Record<string, unknown>>(item: T, conversation: unknown): T => {
    const answer = answers.get(idOf(conversation) ?? '');
    return answer === undefined || interactionIdOf(item.pending_interaction) !== answer.interaction_id ? item : { ...item, pending_answer: answer };
  };
  const answered = kept(body, subjectOf(body, about, true));
  if (!Array.isArray(body.conversations)) return answered;
  return { ...answered, conversations: body.conversations.map((entry: unknown) => (isRecord(entry) ? kept(entry, entry.conversation_id) : entry)) };
}

/**
 * The answer with, for each conversation the Hub keeps a mode for, that mode in place of whatever the host said (or left out); an answer
 * about a conversation the Hub keeps nothing for is left as the host gave it. An answer that names no conversation and says a mode says it
 * of the conversation the call was about (`about`); one that names none and says no mode is left as it is.
 */
export function withKeptModes(body: unknown, modes: ReadonlyMap<string, BotApprovalMode>, about?: string | null): unknown {
  if (!isRecord(body) || modes.size === 0) return body;
  const kept = <T extends Record<string, unknown>>(item: T, id: unknown): T => {
    const mode = modes.get(idOf(id) ?? '');
    return mode === undefined ? item : { ...item, mode };
  };
  const answer = kept(body, subjectOf(body, about, 'mode' in body));
  if (!Array.isArray(body.conversations)) return answer;
  return { ...answer, conversations: body.conversations.map((entry: unknown) => (isRecord(entry) ? kept(entry, entry.conversation_id) : entry)) };
}
