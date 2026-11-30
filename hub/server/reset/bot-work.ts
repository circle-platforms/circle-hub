// A reset stops the Hub and rebuilds its data, so it is held back while a member's bot works (the owner's ruling of 2026-11-30, bot-running.ts): the bot acts on the Hub
// with a credential the Hub gave it, and that credential does not outlive the Hub's stop. The question is the one the commands that take a bot away ask: the host says
// which members have a request queued or running. A reset is held back by any of them, whoever has the bot enabled, and for every scope. What the answer looks like when
// something works is a problem a reset cannot go on with (ResetProblem, as the other things that block it); a host that did not answer and was taken as stopped is a
// notice in the report of the reset, not an obstacle. No host on this machine is silent.
import { RecordsError } from '../../records/api.ts';
import { postgresFor, withSession, type PlatformContext, type SqlSession } from '../../platform/api.ts';
import type { BotConversationStatus } from '../../../contracts/src/bot.ts';
import { refuseWhileRunning, type CancelScene, type HostCall } from '../bot-running.ts';
import { callBot } from '../personal-bot.ts';
import type { ResetProblem } from './types.ts';

export interface BotWork {
  /** What stops the reset: a member's bot works, or the host did not answer in a way the Hub can use. Empty when nothing does. */
  problems: ResetProblem[];
  /** Set when the host did not answer and was taken as stopped: what the report of the reset says about it. */
  notice: ResetProblem | null;
}

/** The Hub's own database read for names and dates; a database that cannot be read (an incompatible one) gives no name and no date, and the question to the host goes on. */
function resetScene(context: PlatformContext, callHost: HostCall): CancelScene {
  const control = postgresFor(context);
  const read = async <T>(fallback: T, ask: (session: SqlSession) => Promise<T>): Promise<T> => {
    try {
      return await withSession(control.connector, control.target.database, ask);
    } catch {
      return fallback;
    }
  };
  const instant = (value: unknown): string => (value instanceof Date ? value.toISOString() : String(value));
  return {
    // A reset is held back by any member's bot: none of these decides whether the host is asked (refuseWhileRunning reads none of them for a reset).
    modelConfigured: async () => true,
    bot: {
      isMemberEnabled: async () => true,
      getSettings: async () => ({ enabled_scope: 'all' }),
      listMemberEnablements: async () => [],
      listConversationStates: (owner) =>
        read([], async (session) =>
          (await session.query('SELECT status, updated_at FROM bot_conversation_states WHERE owner = $1', [owner])).map((row) => ({
            status: row.status as BotConversationStatus,
            updated_at: instant(row.updated_at),
          })),
        ),
    },
    principals: {
      get: (id) =>
        read(null, async (session) => {
          const [row] = await session.query('SELECT name, disabled, deleted_at FROM users WHERE id = $1', [id]);
          return row === undefined ? null : { name: String(row.name), disabled: row.disabled === true, deleted_at: row.deleted_at === null ? null : instant(row.deleted_at) };
        }),
    },
    callHost,
  };
}

/** Asks the bot host who works, over the private socket under the data root, and says what a reset does about the answer. */
export async function botWork(context: PlatformContext, callHost: HostCall = (frame) => callBot(context.layout.root, frame)): Promise<BotWork> {
  try {
    const stopped = await refuseWhileRunning(resetScene(context, callHost), { what: 'reset' });
    return { problems: [], notice: stopped === null ? null : { reason: stopped.fact, nextAction: stopped.next } };
  } catch (error) {
    if (error instanceof RecordsError && (error.code === 'BOT_CONFLICT' || error.code === 'BOT_UPSTREAM_UNAVAILABLE')) {
      return { problems: [{ reason: error.message, nextAction: error.fix ?? '请稍后再试' }], notice: null };
    }
    throw error;
  }
}
