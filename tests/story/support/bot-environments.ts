// The scene of S17-10 (step 17, "他一边让机器人编，一边在自己电脑上用 Circle 做别的"): a member holds one test environment with his own Circle and
// another one with his bot, at the same time. It puts together two things the other support files keep apart: the lab with its test
// environments (support/environments.ts, the workflow test-bed on a Hub with a clock the test moves) and the bot host on the Hub's private
// socket with the credential the Hub hands it (support/bot-work.ts). The bot's calls into the Hub are the ones the host makes: with that
// credential, through the Hub's MCP endpoint, as the member.
//
// The stand-in for the program on the other side (the bot host) is the one of support/bot-work.ts, written from the Hub's side of the
// private socket (handleBot of hub/server/personal-bot.ts, ChatOperationV2 of contracts/src/bot.ts); nothing here adds to it. What the
// bot does with an environment (compile, verify on a device) is Circle's side: what is checked here is what the Hub keeps of the two
// bookings, which the lab reads off the lease table the way the administrator does.
//
// How a booking is made for the bot: the lab's scene books for a TestUser and opens that member's MCP client from the user's id and token.
// The bot is the same member with another credential, so it is given as a second TestUser of that member with the credential as the token
// and an id of its own for the scene's table of clients (the Hub knows only the credential).
//
// Everything is synthetic: names are invented, addresses are from 192.0.2.0/24, nothing outside the machine is reached.
import { osIsolationAvailable } from '../../../hub/rules/api.ts';
import type { CliContext } from '../../../hub/server/api.ts';
import { OPERATOR_TOKEN_VARIABLE, memoryOperatorTokens } from '../../../hub/server/assemble/operator-token.ts';
import { adminCommands } from '../../../hub/server/cli-admin.ts';
import type { CliOptions } from '../../../hub/server/cli.ts';
import { BUILTIN_COMMANDS } from '../../../hub/server/command-registry.ts';
import { UsageError } from '../../../hub/server/errors.ts';
import type { TestUser } from '../../../hub/server/testing-real.ts';
import { conversationOn, enableBot, issuedComputer, type Computer } from './bot.ts';
import { botCredential, startWorkHost, type WorkHost } from './bot-work.ts';
import { openLab, type Lab, type LeaseRow, type Scene } from './environments.ts';
import type { World } from './s05-14/world.ts';
import type { CommandRun, StoryHub } from './story-hub.ts';

// ---------------------------------------------------------------- the lab's Hub seen as the Hub of the bot tests

/**
 * The lab's Hub as the bot tests of support/bot.ts and support/bot-work.ts take it: their calls need the Hub's address, the
 * "circle-hub" commands (with a secret on standard input) and the members' MCP connections.
 */
function storyOver(world: World): StoryHub {
  const hub = world.hub;
  async function run(argv: readonly string[], token: string, secrets: Record<string, string> = {}): Promise<CommandRun> {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const ctx: CliContext = {
      io: { stdout: (line) => void stdout.push(line), stderr: (line) => void stderr.push(line), env: { [OPERATOR_TOKEN_VARIABLE]: token }, cwd: world.scratch },
      config: () => hub.hub.config,
      records: async () => hub.records,
      deps: async () => hub.deps,
      actingAdmin: async () => hub.admin.principal,
    };
    const cliOptions = { io: ctx.io, operatorTokens: () => memoryOperatorTokens(null, '故事测试的空令牌存储') } as CliOptions;
    const [name, ...rest] = argv;
    const builtIn = BUILTIN_COMMANDS.find((entry) => entry.name === name && entry.name !== 'serve' && entry.name !== 'reset');
    const administrative = adminCommands({
      readSecret: async (label) => {
        if (!Object.hasOwn(secrets, label)) throw new Error('故事测试没有给 ' + label + ' 准备值');
        return secrets[label]!;
      },
      assembly: { requireOsIsolation: await osIsolationAvailable(), resourceCacheMs: 0 },
    }).find((entry) => entry.name === name);
    let code = 0;
    try {
      if (builtIn !== undefined) code = await builtIn.handler(rest, ctx, cliOptions);
      else if (administrative !== undefined) code = await administrative.run(rest, ctx);
      else throw new UsageError('未知命令：' + name);
    } catch (error) {
      stderr.push('错误：' + (error instanceof Error ? error.message : String(error)));
      const hint = (error as { hint?: unknown } | null)?.hint;
      if (typeof hint === 'string' && hint.length > 0) stderr.push('处理：' + hint);
      code = error instanceof UsageError ? 2 : 1;
    }
    return { code, stdout, stderr, text: [...stdout, ...stderr].join('\n') };
  }
  return {
    hub,
    admin: hub.admin,
    circleHub: (argv, options = {}) => run(argv, options.token ?? hub.admin.token, options.secrets),
    console: (user = hub.admin) => world.console(user),
    async member(name, packs = []) {
      const user = await hub.createUser(name);
      for (const pack of packs) await hub.assignPack(user.principal, pack);
      return user;
    },
    mcp: (user) => world.mcp(user as TestUser),
    async resourceId(name) {
      const found = (await hub.deps.resources.list(hub.admin.principal)).find((row) => row.name === name);
      if (found === undefined) throw new Error('Hub 里没有叫 ' + name + ' 的业务系统');
      return found.id;
    },
    later: () => hub.hub.connectors.refresh(),
    close: () => world.close(),
  };
}

// ---------------------------------------------------------------- the lab with the bot host

export interface BotLab {
  lab: Lab;
  /** The lab's Hub as the bot tests take it. */
  story: StoryHub;
  host: WorkHost;
  close(): Promise<void>;
}

/** The lab (one Hub with the test-bed workflow) with the bot host on its private socket and the model connection saved: every member has the bot. */
export async function openBotLab(): Promise<BotLab> {
  const lab = await openLab();
  const story = storyOver(lab.world);
  const host = await startWorkHost(story);
  await enableBot(story);
  return {
    lab,
    story,
    host,
    async close() {
      await host.stop().catch(() => undefined);
      await lab.close();
    },
  };
}

// ---------------------------------------------------------------- one member with two sides

/** The member as his bot calls the Hub: the credential the Hub handed the host, as the token of a second TestUser of the same member. */
function asBot(member: TestUser, credential: string): TestUser {
  return { ...member, token: credential, user: { ...member.user, id: member.user.id + '#bot' } };
}

export interface BotBeds {
  scene: Scene;
  story: StoryHub;
  host: WorkHost;
  /** The member: his own Circle books through him. */
  member: TestUser;
  /** The same member as his bot is for the Hub. */
  bot: TestUser;
  /** One computer of his and his conversation with the bot (to say stop on). */
  computer: Computer;
  conversation: string;
  /** The environments: one for his Circle and one for the bot, both his to use, and one that is not assigned to him. */
  beds: { circle: string; bot: string; spare: string };
}

/** A member with his own Circle and his bot: the workflow is assigned to him and so are two environments; a third one is assigned to nobody. */
export async function openBotBeds(botLab: BotLab, tag: string): Promise<BotBeds> {
  const scene = botLab.lab.scene(tag);
  const member = await scene.person('a');
  const [circle, bot, spare] = await scene.declare('circle', 'bot', 'spare');
  await scene.allow(member, [circle!, bot!]);
  const credential = await botCredential(botLab.story, botLab.host, member);
  const computer = await issuedComputer(botLab.story, member, 'synthetic-computer-' + tag);
  const conversation = await conversationOn(botLab.story, computer.token);
  return { scene, story: botLab.story, host: botLab.host, member, bot: asBot(member, credential), computer, conversation, beds: { circle: circle!, bot: bot!, spare: spare! } };
}

/** The lines of the lease table that belong to one environment, as the administrator reads them: what a booking of that environment shows. */
export async function linesOf(beds: BotBeds, bed: string): Promise<string[]> {
  return (await beds.scene.leaseRows()).filter((row: LeaseRow) => row.bed === bed).map((row) => row.raw);
}

/** What one booking of an environment holds in the lease table: who holds which device, in which run. */
export interface Holding {
  bed: string;
  holder: string | null;
  run: string | null;
}

export async function holdingsOf(beds: BotBeds): Promise<Holding[]> {
  return (await beds.scene.leaseRows()).filter((row: LeaseRow) => row.device !== null).map((row) => ({ bed: row.bed, holder: row.holder, run: row.run }));
}
