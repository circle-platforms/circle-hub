// The renewal of the credential the bot host acts as a member with (17-2: he closes his computer, the bot goes on compiling, and what it
// needs of the Hub's tools while he is away must still reach the Hub as him). The credential is short-lived and reaches the host only over
// its private socket, with a call of the member or from here. On a timer the Hub asks the host which members have a request queued or
// running, and gives the host a new token for each of them who may still use his bot. The token alone: the address it is used at is the
// one his own last call brought and the host kept. Nothing is presented to the Hub, so an old credential renews nothing.
//
// A renewal is not a call of the member: no call-log line, nothing a member can see, no record. The Hub counts it in its telemetry
// (a background round, `renew-bot-credential`); no token goes into a log line, a status or an error text.
import { background, setTraceStatus } from '../telemetry/api.ts';
import { isMemberId, redactDelegationTokens, type BotDelegationManager } from './bot-delegation.ts';
import { describeError } from './notes.ts';

/** What the Hub names itself in a frame that is its own and not a member's (the same owner as the configuration frames). */
const HUB_OWNER = '_hub';

/** What the Hub asks the host to learn which members have a request queued or running: its renewal asks it on a timer, and the commands that take a bot away from a member ask it first (bot-running.ts). */
export const WORKING_QUESTION = Object.freeze({ owner: HUB_OWNER, op: Object.freeze({ action: 'working' }) });

/** The most members one round renews for: a host that names more is not believed beyond this. */
export const MAX_RENEWED_PER_ROUND = 256;

/** One frame to the host over its private socket and the answer to it (callBot of personal-bot.ts). */
export type BotHostCall = (frame: unknown) => Promise<{ status: number; body: unknown; socketAbsent?: boolean }>;

export interface BotRenewalOptions {
  delegation: Pick<BotDelegationManager, 'renewalFor'>;
  callHost: BotHostCall;
  /**
   * Whether this member may still use his bot, as the Hub decides it for his own calls: his account is active and the bot is
   * enabled for him. A member who may not has no credential renewed; the one the host holds runs out.
   */
  mayUse(memberId: string): Promise<boolean>;
  /** The operator's log; the first line of a kind of failure only, until a round goes well. Never receives a token. */
  log?: (line: string) => void;
}

/** What one round did, by member: how many of those the host named got a new token, and why the others did not. */
export interface BotRenewalReport {
  /** The members the host named: a request of each is queued or running. */
  named: number;
  renewed: number;
  /** Not renewed: he may no longer use his bot, or the cap since his own last call has run out, or none of his calls is known to this process. */
  ended: number;
  /** The host answered and did not take it: his request ended meanwhile, or the host keeps no address for him. */
  notTaken: number;
  /** Not renewed for want of an answer: the host did not answer, answered an error, or a check of his threw. */
  failed: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The members a host names, as far as it is believed: ids of the form the Hub gives, once each, at most a round's worth. */
function membersNamed(body: unknown): string[] {
  const named = isRecord(body) && Array.isArray(body.members) ? body.members : [];
  return [...new Set(named.filter(isMemberId))].slice(0, MAX_RENEWED_PER_ROUND);
}

export function createBotRenewal(options: BotRenewalOptions): { round(): Promise<BotRenewalReport | null> } {
  let complained: string | null = null;
  const complain = (key: string, line: string): void => {
    if (complained === key) return;
    complained = key;
    options.log?.(redactDelegationTokens(line));
  };

  async function renewAll(members: readonly string[]): Promise<BotRenewalReport> {
    const report: BotRenewalReport = { named: members.length, renewed: 0, ended: 0, notTaken: 0, failed: 0 };
    for (const [index, member] of members.entries()) {
      try {
        if (!(await options.mayUse(member))) {
          report.ended += 1;
          continue;
        }
        const token = options.delegation.renewalFor(member);
        if (token === null) {
          report.ended += 1;
          continue;
        }
        const taken = await options.callHost({ owner: member, op: { action: 'renew' }, mcpDelegation: { token } });
        if (taken.status !== 200) {
          report.failed += 1;
          // The host is gone or stopped answering: the members after him would meet the same, each after waiting for it
          if (taken.status === 503) {
            report.failed += members.length - index - 1;
            complain('renew-unavailable', '续机器人宿主的凭据时宿主没有回答，这一轮到此为止');
            break;
          }
          continue;
        }
        if (isRecord(taken.body) && taken.body.renewed === true) report.renewed += 1;
        else report.notTaken += 1;
      } catch (error) {
        report.failed += 1;
        complain('renew-error', `续机器人宿主的凭据出错：${describeError(error)}`);
      }
    }
    return report;
  }

  return {
    /**
     * Asks the host who has a request queued or running and renews for each. Null when nobody does or the host cannot be asked:
     * no round is counted then, since nothing was renewed or refused.
     */
    async round() {
      const asked = await options.callHost(WORKING_QUESTION);
      if (asked.status !== 200) {
        // No host on this machine is no fault: nobody's request runs then. A host that answers badly is said once.
        if (asked.socketAbsent !== true) complain(`working:${asked.status}`, `续机器人宿主的凭据：宿主没有说谁有请求在排队或运行（状态 ${asked.status}）`);
        return null;
      }
      complained = null;
      const members = membersNamed(asked.body);
      if (members.length === 0) return null;
      return background('renew-bot-credential', async () => {
        const report = await renewAll(members);
        // That a member may no longer use his bot is how his chain ends, not a fault; what the host did not take or did not answer is
        const trouble = report.notTaken > 0 || report.failed > 0;
        setTraceStatus(trouble ? 'warning' : 'default', `${report.named} 位成员有请求：续了 ${report.renewed}，不再续 ${report.ended}，宿主没收 ${report.notTaken}，失败 ${report.failed}`);
        return report;
      });
    },
  };
}
