import { diagnoseRecordsSchema } from '../records/api.ts';
import { isAdmin } from '../records/api.ts';
import { BUILTIN_COMMANDS, RESERVED_DESCRIPTIONS } from './command-registry.ts';
import {deletionCheck,deleteMember,DELETION_EFFECT,handoverLines,assetHandoverLines,attachLeaseHandover} from './member-deletion.ts';
// `circle-hub <command>`: the server's commands. main(argv) returns the exit code and never runs on import (bin/circle-hub
// calls it). Platform commands go to hub/platform's runPlatformCommand; serve is main.ts; user, token, logs and run need only
// records (run show the assembly module's command-time assembly; run list the same records, administrator only); pack,
// resource, secret, knowledge, init-admin, operator-token and anything else the assembly module registers through
// registerCommand. The built-in commands that change state (user create once an admin exists, user disable|enable|rename,
// token issue|revoke) act as the admin of the operator token (CIRCLE_HUB_TOKEN, else the deployment's operator token file), like the
// assembly's; the read-only ones that read as an account (logs export, run show) read as the token's account, like the
// assembly's listings. run list is read-only and refuses every account that is not an administrator. Output is Chinese, made safe for a
// terminal (stored text may come from users' documents), and never shows a secret: a token is printed once, when it is
// issued, and never again.
import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DELIVERY_DISPOSITION, PERMISSION_ROLE, isPermissionRole, labelOf, uiLabelOf, type PermissionRole } from '../../contracts/generated/vocabulary.ts';
import { HubConfigError, HubEnvironmentError, assertNoRetiredEnvironment, type HubConfig } from '../config/index.ts';
import { DEFAULT_EVENT_LIMIT, DEFAULT_SINCE_MS, MAX_EVENT_LIMIT, eventLines, healthLines, healthReader, parseSince, type HealthReader } from '../health/api.ts';
import { PLATFORM_COMMANDS, hubKeyProvider, isPlatformCommand, liveKeyPipe, platformCommands } from '../platform/api.ts';
import { Database, createPool } from '../records/api.ts';
import { activeDispatchJobsForUser } from '../dispatch/api.ts';
import { LeaseService } from '../leases/api.ts';
import { createPackRegistry } from '../runs/api.ts';
import { RecordsError, openRecords, type CallLogLine, type Principal, type RecordsKit, type User } from '../records/api.ts';
import type { AssemblyModule, CliCommand, CliContext, CliIo, RegisterCommand, ServerDeps } from './api.ts';
import { OPERATOR_TOKEN_VARIABLE, takeEnvironmentToken, type OperatorTokenStore } from './assemble/operator-token.ts';
import { jsonSafe, terminalSafe } from './assemble/terminal.ts';
import type { Cancelling, StoppedHost } from './bot-running.ts';
import type { OperatorAct } from './cli-admin.ts';
import { AssemblyMissingError, CliError, UsageError, isAssemblyMissing } from './errors.ts';
import { deploymentEnvironment, loadServerConfig, prepareDatabase, serve, type ServeOptions } from './main.ts';
import { commandStep, setTraceStatus, startTelemetry, startTrace, step, traceSinkInstalled, tracing, type Telemetry } from '../telemetry/api.ts';
import { readReleaseId } from './release.ts';
import { listRunInventory, RUN_LIST_DEFAULT_LIMIT, RUN_LIST_MAX_LIMIT, RUN_LIST_STATES, runListLines, type RunListState } from './run-list.ts';
import { countsLine } from './claims.ts';
import { DEFAULT_ADMIN_NAME, initialPassword } from '../records/api.ts';
import { issueSetupCode, issueRebuildCode } from './setup-code.ts';
import { BATCH_DEFAULT_CONCURRENCY, BATCH_MAX_CONCURRENCY, BATCH_MAX_INTERVAL_MS, BATCH_MAX_OBJECTS, BATCH_MAX_PER_RUN, RUN_BATCH_USAGE, batchLines, boundedOption, labelOfRow, objectsOf, startBatch } from './cli-run-batch.ts';

export interface CliOptions extends Omit<ServeOptions, 'io'> {
  io: CliIo;
  /**
   * Where the built-in state-changing commands find the operator token when CIRCLE_HUB_TOKEN is not set; default the
   * deployment's operator token file (as the assembly's commands). Tests pass a store of their own: never the owner's data root.
   */
  operatorTokens?: (config: HubConfig, service: string) => OperatorTokenStore;
}

/** Commands the assembly module registers; while the module in use does not, they print a clear message. */
const RESERVED_COMMAND_DESCRIPTIONS = RESERVED_DESCRIPTIONS;
export const RESERVED_COMMANDS: readonly string[] = Object.keys(RESERVED_COMMAND_DESCRIPTIONS);
const BUILT_IN = new Set(['help', ...BUILTIN_COMMANDS.map(command => command.name)]);
const COMMAND_NAME = /^[a-z][a-z0-9-]{1,30}$/;

const registry = new Map<string, CliCommand>();

/** Adds a command (the assembly step calls this). Built-in and platform names cannot be replaced; a name is registered once. */
export function registerCommand(command: CliCommand): void {
  if (typeof command?.name !== 'string' || !COMMAND_NAME.test(command.name) || typeof command.run !== 'function') throw new TypeError('a command has a lowercase name and a run function');
  if (BUILT_IN.has(command.name) || isPlatformCommand(command.name)) throw new Error(`命令 ${command.name} 是内置命令，不能替换`);
  if (registry.has(command.name)) throw new Error(`命令 ${command.name} 已经注册过`);
  registry.set(command.name, command);
}

export function registeredCommands(): CliCommand[] {
  return [...registry.values()];
}

function usage(extra: readonly CliCommand[]): string {
  const lines = [
    '用法：circle-hub <命令>',
    '',
    ...BUILTIN_COMMANDS.flatMap(command => command.help),
    ...extra.map((command) => `  ${command.name.padEnd(44)} ${command.summary}`),
    ...Object.entries(RESERVED_COMMAND_DESCRIPTIONS).filter(([name]) => !extra.some((command) => command.name === name)).map(([name, description]) => `  ${name.padEnd(44)} ${description}；由装配模块注册；这个装配模块没有注册它`),
    '',
    `平台命令 ${PLATFORM_COMMANDS.join('、')} 由 hub/platform 执行（例如 circle-hub status），用法见 hub/platform/README.md。`,
    `改变状态的命令（建用户、停用、恢复、改名、签发和撤销令牌，以及装配模块的这类命令）以操作令牌的管理员身份执行：${OPERATOR_TOKEN_VARIABLE}（只给一条命令：${OPERATOR_TOKEN_VARIABLE}="$T" circle-hub <命令>），没有时用数据根私有密钥文件里的操作令牌（init-admin、operator-token set 或 operator-token reissue 存进去）。`,
    '只读命令（logs export、run show 和装配模块的列表）有操作令牌时以令牌的账号读，--as 只能写这个账号；没有令牌时 --as 指明以哪位管理员的身份读，只有一位启用中的管理员时可以省略。',
    'run list 也是只读，但只允许管理员；普通用户的令牌会被拒绝。它按已有的运行和验证结果列出，不新写存储，不输出提交正文、引文或凭据。--limit 默认 50，最大 500，按开始时间新到旧；还有更多时给出下一页游标，不悄悄截断。未知和各要求终态取最新一条已受理结果，没有已受理结果时未知为 0、终态为无。验证状态取最新一条验证结果：没有结果是进行中。',
  ];
  return lines.join('\n');
}

/** A state-changing command takes no --as: who it acts as is the operator token's account. */
function noAs(as: string | undefined): void {
  if (as !== undefined) {
    throw new UsageError(`改变状态的命令不用 --as：它以操作令牌的管理员身份执行（${OPERATOR_TOKEN_VARIABLE}，没有时用私有密钥文件里的操作令牌）`);
  }
}

/** The operator token rules of the assembly's commands (hub/server/cli-admin.ts, loaded only when a command needs them). */
async function tokenRules(options: CliOptions) {
  const rules = await import('./cli-admin.ts');
  const tokens = options.operatorTokens === undefined ? {} : { tokens: options.operatorTokens };
  return {
    /** The enabled admin of the operator token, for a built-in state-changing command. */
    member:(ctx:CliContext):Promise<Principal>=>rules.operatorMember(ctx,tokens),
    admin: (ctx: CliContext): Promise<Principal> => rules.operatorAdmin(ctx, tokens),
    /** The same, for a command that may cut off its own token (token revoke, user disable). */
    act: (ctx: CliContext): Promise<OperatorAct> => rules.operatorAct(ctx, tokens),
    /** Who a built-in read-only command reads as: the operator token's account, else --as or the only enabled admin. */
    viewer: (ctx: CliContext, as: string | undefined): Promise<Principal> => rules.operatorViewer(ctx, tokens, as),
    /**
     * The rule of bot-running.ts for a built-in command that stops or deletes an account: throws while the member's bot runs a task, and returns the words to
     * add to the answer when the bot host did not answer and was taken as stopped.
     */
    refuseWhileBotRuns: (ctx: CliContext, cancelling: Cancelling): Promise<StoppedHost | null> => rules.refuseWhileBotRuns(ctx, tokens, cancelling),
  };
}

async function operatorOf(ctx: CliContext, options: CliOptions): Promise<Principal> {
  return (await tokenRules(options)).admin(ctx);
}

/** What a state-changing built-in says after it ran when it cut off the operator token it acted with. */
async function sayIfLost(io: CliIo, act: OperatorAct): Promise<void> {
  const notice = await act.noticeIfLost();
  if (notice !== null) io.stderr(terminalSafe(`注意：${notice}`));
}

/** A line of stored text (names, labels, ids from users' documents) for the terminal: control characters as escapes. */
const out = (io: CliIo, line: string): void => io.stdout(terminalSafe(line));

/** `positionals` arguments, or from `positionals` to `most` when an argument may be left out. */
function parse<T extends Record<string, { type: 'string' | 'boolean' }>>(args: readonly string[], options: T, positionals: number, most = positionals) {
  let parsed;
  try {
    parsed = parseArgs({ args: [...args], options, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const given = parsed.positionals.length;
  if (given < positionals || given > most) throw new UsageError(`需要 ${most === positionals ? positionals : `${positionals} 至 ${most}`} 个参数，给了 ${given} 个`);
  return parsed;
}

/**
 * The context of one CLI invocation: configuration (CIRCLE_HUB_TOKEN accepted, for the operator token) and records are
 * opened lazily, once, and closed at the end; the full dependencies come from the module's command-time assembly.
 */
function contextFor(options: CliOptions, assembly: () => Promise<AssemblyModule>): CliContext & { close(): Promise<void> } {
  let config: HubConfig | undefined;
  let records: Promise<RecordsKit> | undefined;
  const ctx = {
    io: options.io,
    config(): HubConfig {
      config ??= loadServerConfig(options.io.env, { command: true });
      return config;
    },
    records(): Promise<RecordsKit> {
      records ??= (async () => {
        const loaded = ctx.config();
        await prepareDatabase(loaded, options);
        return openRecords(loaded, { keyProvider: (options.keyProvider ?? hubKeyProvider)(options.io.env), migrate: false, ...(options.now ? { now: options.now } : {}) });
      })();
      return records;
    },
    async deps(): Promise<ServerDeps> {
      const module = await assembly();
      // Never serve's assemble: a command needs neither the vault master key nor the sandbox probe.
      if (module.assembleCommand === undefined) {
        throw new AssemblyMissingError('这个装配模块没有给单条命令用的装配（assembleCommand），要用运行、知识或连接器模块的命令用不了');
      }
      return module.assembleCommand(ctx.config(), await ctx.records(), { stderr: (line) => options.io.stderr(line) });
    },
    async actingAdmin(as?: string): Promise<Principal> {
      const kit = await ctx.records();
      if (as !== undefined) {
        const user = await findUser(kit, as);
        if (user === null || !isAdmin(user) || user.disabled) throw new CliError(`${as} 不是启用中的管理员`);
        return { id: user.id, name: user.name, role: user.role };
      }
      const admins = (await kit.principals.list()).filter((user) => isAdmin(user) && !user.disabled);
      if (admins.length === 0) throw new CliError('还没有管理员', `先建第一位管理员：circle-hub init-admin [<名字>] 或 circle-hub user create [<名字>] --role admin；省略名字时为 ${DEFAULT_ADMIN_NAME}`);
      if (admins.length > 1) throw new CliError('有多位管理员，要用 --as <名字> 指明以谁的身份操作');
      return { id: admins[0].id, name: admins[0].name, role: admins[0].role };
    },
    async close(): Promise<void> {
      if (records !== undefined) await (await records.catch(() => null))?.close();
    },
  };
  return ctx;
}

async function findUser(kit: RecordsKit, nameOrId: string): Promise<User | null> {
  return /^usr_[0-9a-z]{26}$/.test(nameOrId) ? kit.principals.get(nameOrId) : kit.principals.findByName(nameOrId);
}

async function requireUser(kit: RecordsKit, nameOrId: string): Promise<User> {
  const user = await findUser(kit, nameOrId);
  if (user === null) throw new CliError(`没有用户 ${nameOrId}`);
  return user;
}

const roleText = (role: PermissionRole) => labelOf('permission_role', role);

export async function userCommand(args: readonly string[], ctx: CliContext, options: CliOptions): Promise<number> {
  const [sub, ...rest] = args;
  const io = ctx.io;
    const disable_enable = async (): Promise<number> => {
    const { values, positionals } = parse(rest, { as: { type: 'string' } }, 1);
    noAs(values.as);
    const act = await (await tokenRules(options)).act(ctx);
    const kit = await ctx.records();
    const user = await requireUser(kit, positionals[0]);
    let releasedKeys: string[] = [];
    let changed: User;
    let stopped: StoppedHost | null = null;
    if (sub === 'disable') {
      // His account is not stopped while his bot runs a task: the credential the bot acts with would stop at once (bot-running.ts).
      stopped = await (await tokenRules(options)).refuseWhileBotRuns(ctx, { what: 'account', action: 'disable', member: { id: user.id, name: user.name } });
      const leaseDb = new Database(createPool(ctx.config().database, 2));
      try {
        const leases = new LeaseService(leaseDb, { records: kit.store, ...(options.now ? { now: async () => options.now!() } : {}) });
        changed = await kit.principals.setDisabled(act.admin, user.id, true, {
          beforeDisable: async (target, tx) => {
            const released = await leases.releaseForUser({
              userId: target.id,
              by: act.admin.id,
              reason: '停用账户自动释放持有的租约',
              tx,
              guard: async (holding) => {
                const jobs = await activeDispatchJobsForUser(kit.store, target.id, holding.map((row) => row.key), tx);
                if (jobs.length) {
                  throw new CliError(
                    `作业 ${jobs.join('、')} 还没有终态或仍待处置，停用账户不能停止网关上的远程作业`,
                    '等这些作业结束，或用 circle-hub job status 查看并用 job dispose 处置后再停用',
                  );
                }
              },
            });
            releasedKeys = released.keys;
          },
        });
      } finally {
        await leaseDb.end();
      }
    } else {
      changed = await kit.principals.setDisabled(act.admin, user.id, false);
    }
    const leaseNote = releasedKeys.length ? `；已自动释放 ${releasedKeys.length} 个租约（${releasedKeys.join('、')}）` : '';
    out(io, `${changed.name}（${changed.id}）${labelOf('account_status', changed.disabled ? 'disabled' : 'enabled')}${changed.disabled ? `：它的令牌立即失效${leaseNote}` : ''}`);
    if (stopped !== null) out(io, stopped.text);
    if (changed.disabled) await sayIfLost(io, act);
    return 0;
  };
  const handlers: Record<string, () => Promise<number>> = {
    'create': async () => {
    const { values, positionals } = parse(rest, { role: { type: 'string' }, as: { type: 'string' } }, 0, 1);
    noAs(values.as);
    const role = values.role ?? 'user';
    if (!isPermissionRole(role)) throw new UsageError(`角色只能是 ${PERMISSION_ROLE.map((code) => `${code}（${roleText(code)}）`).join('、')}`);
    const kit = await ctx.records();
    const admins = (await kit.principals.list()).filter((user) => isAdmin(user));
    if (admins.length === 0) {
      if (!isAdmin({ role })) throw new CliError('还没有管理员', `先建第一位管理员：circle-hub init-admin [<名字>]（令牌存进私有密钥文件），或 circle-hub user create [<名字>] --role admin（令牌显示一次）；省略名字时为 ${DEFAULT_ADMIN_NAME}`);
      const password = initialPassword();
      const { user, token } = await kit.principals.bootstrapAdmin(positionals[0] ?? DEFAULT_ADMIN_NAME, {password,mustChange:true});
      io.stdout('初始密码（仅显示一次，首次登录必须修改）：');
      io.stdout(password);
      out(io, `已建立第一位管理员 ${user.name}`);
      io.stdout(`它的令牌 ${token.id} 只显示这一次，请立即保存到只有你能读的地方：`);
      io.stdout(token.token);
      return 0;
    }
    if (positionals[0] === undefined) throw new UsageError('已经有管理员：建用户要给出名字');
    const by = await operatorOf(ctx, options);
    const password = initialPassword();
    const user = await kit.principals.createUser(by, positionals[0], role, {password,mustChange:true});
    io.stdout('初始密码（仅显示一次，首次登录必须修改）：');
    io.stdout(password);
    out(io, `已建立用户 ${user.name}（${roleText(user.role)}）`);
    return 0;
  },
    'list': async () => {
    const { values } = parse(rest, { json: { type: 'boolean' } }, 0);
    const kit = await ctx.records();
    const users = (await kit.principals.list()).map(user=>user.deleted_at?{...user,name:uiLabelOf('account_display_name','deleted_member')}:user);
    if (values.json) { io.stdout(jsonSafe(JSON.stringify(users))); return 0; }
    if (users.length === 0) io.stdout('还没有用户');
    for (const user of users) out(io, [user.name, roleText(user.role), labelOf('account_status', user.deleted_at?'deleted':user.disabled ? 'disabled' : 'enabled'), user.created_at].join('\t'));
    return 0;
  },
    'delete': async () => {
    const {values,positionals}=parse(rest,{'dry-run':{type:'boolean'},json:{type:'boolean'},confirm:{type:'boolean'},'operation-id':{type:'string'},'expected-state':{type:'string'},epoch:{type:'string'},'handover-to':{type:'string'},as:{type:'string'}},1);noAs(values.as);
    const member=positionals[0];if(!/^usr_[0-9a-z]{26}$/.test(member))throw new UsageError('永久删除须使用用户编号，不能使用名字');
    if(values.confirm&&values['dry-run'])throw new UsageError('检查与确认不能同时执行');
    const by=await operatorOf(ctx,options),kit=await ctx.records();
    const handoverTo=values['handover-to']!==undefined?(await requireUser(kit,values['handover-to'])).id:undefined;
    createPackRegistry({records:kit,extractDir:join(kit.config.dataDir,'packs'),...(options.now?{now:options.now}:{})});
    const leaseDb=new Database(createPool(ctx.config().database,2));
    try{
      const leases=new LeaseService(leaseDb,{records:kit.store,...(options.now?{now:async()=>options.now!()}:{})});
      attachLeaseHandover(kit,leases);
      if(!values.confirm){
        const check=await deletionCheck(kit,by,member,handoverTo===undefined?undefined:{handoverTo});
        if(values.json)io.stdout(JSON.stringify(check));
        else{
          out(io,DELETION_EFFECT);
          out(io,`清除范围：记录 ${check.preview.counts.records}，载荷 ${check.preview.counts.payloads}，原件 ${check.preview.counts.objects}，来源确认 ${check.preview.counts.attributions}，归档登记 ${check.preview.counts.archives}，私人版本 ${check.preview.counts.private_versions}，机器人私聊附件 ${check.preview.bot_files.count} 份（${check.preview.bot_files.bytes} 字节）`);
          if(check.preview.handover_to){
            const receiver=await kit.principals.get(check.preview.handover_to);
            const basis=check.preview.handover_source==='explicit'?'指定的接收管理员':'最早在职管理员';
            out(io,`交接接收人：${receiver?.name??check.preview.handover_to}（${check.preview.handover_to}，${basis}）`);
          }
          for(const line of [...handoverLines(check.preview),...assetHandoverLines(check.preview)])out(io,line);
          io.stdout(check.command);
        }
        return 0;
      }
      if(!values['operation-id'])throw new UsageError('确认须带上检查结果中的 --operation-id');
      // Only the deletion itself is held back; the check above changes nothing. Not while his bot runs a task: the credential the bot acts with would end at once (bot-running.ts).
      const stopped=await (await tokenRules(options)).refuseWhileBotRuns(ctx,{what:'account',action:'delete',member:{id:member,name:(await kit.principals.get(member))?.name??'该用户'}});
      const receipt=await deleteMember(kit,by,member,values['operation-id'],values['expected-state'],values.epoch,handoverTo===undefined?undefined:{handoverTo});
      if(values.json)io.stdout(JSON.stringify(receipt));
      else out(io,`${labelOf('account_status','deleted')}（${member}）；私人内容已清除，私人工作流和 skill、团队包与租约前缀登记按检查结果转给接收管理员，活动租约已释放，审计记录 ${receipt.record}`);
      // The words to add go to the other stream when the answer is JSON, so that it stays one document.
      if(stopped!==null){if(values.json)io.stderr(terminalSafe(stopped.text));else out(io,stopped.text);}
      return 0;
    }finally{await leaseDb.end();}
  },
    'password-reset': async () => {
    const { values, positionals } = parse(rest, { as: { type: 'string' } }, 1);
    noAs(values.as);
    const by = await operatorOf(ctx, options);
    const kit = await ctx.records();
    const user = await requireUser(kit, positionals[0]);
    const password = await kit.principals.resetPassword(by, user.id);
    out(io, `已重置 ${user.name}（${user.id}）的密码；该账户的控制台会话已失效`);
    io.stdout('初始密码（仅显示一次，首次登录必须修改）：');
    io.stdout(password);
    return 0;
  },
    'disable': disable_enable,
    'enable': disable_enable,
    'rename': async () => {
    const { values, positionals } = parse(rest, { as: { type: 'string' } }, 2);
    noAs(values.as);
    const by = await operatorOf(ctx, options);
    const kit = await ctx.records();
    const user = await requireUser(kit, positionals[0]);
    const renamed = await kit.principals.rename(by, user.id, positionals[1]);
    out(io, `已把 ${user.name}（${user.id}）改名为 ${renamed.name}；登录控制台和 --as 从现在起用新名字，旧名字不再可用；记录按用户编号引用，不受影响`);
    return 0;
  },
    'set-role': async () => {
    const { values, positionals } = parse(rest, { as: { type: 'string' } }, 2);
    noAs(values.as);
    const role = positionals[1];
    if (!isPermissionRole(role)) throw new UsageError(`角色只能是 ${PERMISSION_ROLE.map((code) => `${code}（${roleText(code)}）`).join('、')}`);
    const act = await (await tokenRules(options)).act(ctx);
    const kit = await ctx.records();
    const user = await requireUser(kit, positionals[0]);
    if (user.role === role) {
      out(io, `${user.name}（${user.id}）现在已经是${roleText(role)}`);
      return 0;
    }
    const changed = await kit.principals.setRole(act.admin, user.id, role);
    out(io, `已将 ${changed.name}（${changed.id}）的角色改为${roleText(changed.role)}；现有会话与客户端令牌保持有效，自下一次请求起按新角色鉴权`);
    if (changed.role !== 'admin') await sayIfLost(io, act);
    return 0;
  },
  };
  const handler = sub !== undefined && Object.hasOwn(handlers, sub) ? handlers[sub] : undefined;
  if (handler === undefined) throw new UsageError('user 的子命令是 create、list、disable、enable、rename、set-role、delete 或 password-reset');
  return handler();
}

export async function tokenCommand(args: readonly string[], ctx: CliContext, options: CliOptions): Promise<number> {
  const [sub, ...rest] = args;
  const io = ctx.io;

  const handlers: Record<string, () => Promise<number>> = {
    'issue': async () => {
    const { values, positionals } = parse(rest, { label: { type: 'string' }, raw: { type: 'boolean' }, as: { type: 'string' } }, 1);
    noAs(values.as);
    const by = await operatorOf(ctx, options);
    const kit = await ctx.records();
    const user = await requireUser(kit, positionals[0]);
    const token = await kit.principals.issueToken(by, user.id, values.label ?? '');
    const issued = terminalSafe(`已为 ${user.name} 签发令牌 ${token.id}${token.label ? `（${token.label}）` : ''}`);
    if (values.raw === true) {
      // TOKEN=$(circle-hub token issue <user> --raw): stdout holds the token and a newline only, nothing to log.
      io.stderr(`${issued}；令牌只在标准输出上出现这一次`);
      io.stdout(token.token);
      return 0;
    }
    io.stdout(`${issued}。令牌只显示这一次，请立即保存到只有用户能读的地方：`);
    io.stdout(token.token);
    return 0;
  },
    'revoke': async () => {
    const { values, positionals } = parse(rest, { as: { type: 'string' } }, 1);
    noAs(values.as);
    const act = await (await tokenRules(options)).act(ctx);
    const kit = await ctx.records();
    const revoked = await kit.principals.revokeToken(act.admin, positionals[0]);
    if (!revoked) throw new CliError(`没有令牌 ${positionals[0]}，或它已经撤销`);
    out(io, `令牌 ${positionals[0]} 已撤销，立即失效`);
    // Revocation is never refused (it is how a leaked token is stopped); revoking the operator token itself is said, with
    // the way back (operator-token reissue), since nothing else then holds an admin token.
    await sayIfLost(io, act);
    return 0;
  },
    'list': async () => {
    const { positionals } = parse(rest, {}, rest.length === 0 ? 0 : 1);
    const kit = await ctx.records();
    const users = positionals.length === 0 ? await kit.principals.list() : [await requireUser(kit, positionals[0])];
    let count = 0;
    for (const user of users) {
      for (const token of await kit.principals.tokens(user.id)) {
        count += 1;
        out(io, [token.id, user.deleted_at?`${uiLabelOf('account_display_name','deleted_member')}（${user.id}）`:user.name, token.label || '—', token.created_at, token.last_used_at ?? '未用过', token.revoked_at === null ? '有效' : `已撤销 ${token.revoked_at}`].join('\t'));
      }
    }
    if (count === 0) io.stdout('没有令牌');
    return 0;
  },
  };
  const handler = sub !== undefined && Object.hasOwn(handlers, sub) ? handlers[sub] : undefined;
  if (handler === undefined) throw new UsageError('token 的子命令是 issue、revoke 或 list');
  return handler();
}

function isoTime(value: string | undefined, flag: string): string | undefined {
  if (value === undefined) return undefined;
  const time = Date.parse(value);
  if (Number.isNaN(time)) throw new UsageError(`${flag} 不是时间，例如 2026-10-21T08:00:00Z`);
  return new Date(time).toISOString();
}

export async function logsCommand(args: readonly string[], ctx: CliContext, options: CliOptions): Promise<number> {
  const [sub, ...rest] = args;
  if (sub !== 'export') throw new UsageError('logs 的子命令是 export');
  const { values } = parse(
    rest,
    { from: { type: 'string' }, to: { type: 'string' }, user: { type: 'string' }, tool: { type: 'string' }, run: { type: 'string' }, out: { type: 'string' }, as: { type: 'string' } },
    0,
  );
  const from = isoTime(values.from, '--from');
  const to = isoTime(values.to, '--to');
  const kit = await ctx.records();
  // The viewer's view (records): an admin's has every call with its admin note, a user's only their own calls.
  const by = await (await tokenRules(options)).viewer(ctx, values.as);
  const userId = values.user === undefined ? undefined : (await requireUser(kit, values.user)).id;
  const lines: CallLogLine[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: CallLogLine[]; next: string | null } = await kit.callLog.query(by, {
      ...(userId === undefined ? {} : { userId }),
      ...(values.tool === undefined ? {} : { tool: values.tool }),
      ...(values.run === undefined ? {} : { runId: values.run }),
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
      limit: 500,
      newestFirst: false,
      cursor,
    });
    lines.push(...page.items);
    cursor = page.next;
  } while (cursor !== null);
  // JSON escapes C0 controls; jsonSafe also the C1 and bidirectional controls it leaves raw (the same JSON values).
  const text = lines.map((line) => jsonSafe(JSON.stringify(line))).join('\n');
  if (values.out !== undefined) {
    const target = isAbsolute(values.out) ? values.out : resolve(ctx.io.cwd, values.out);
    try {
      await writeFile(target, lines.length === 0 ? '' : `${text}\n`, { mode: 0o600, flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new CliError(`${target} 已经存在，不覆盖`);
      throw error;
    }
    ctx.io.stdout(`导出了 ${lines.length} 行调用日志到 ${target}（只有你能读）`);
  } else {
    for (const line of lines) ctx.io.stdout(jsonSafe(JSON.stringify(line)));
  }
  return 0;
}

const USER_ID = /^usr_[0-9a-z]{26}$/;

function packIdOf(value: string | undefined): string | null {
  if (value === undefined) return null;
  const id = value.split('@')[0] ?? '';
  if (!/^[a-z][a-z0-9-]{0,80}$/.test(id)) throw new UsageError('--pack 要包标识（版本号会被忽略）');
  return id;
}

function stateOf(value: string | undefined): RunListState | null {
  if (value === undefined) return null;
  if (!(RUN_LIST_STATES as readonly string[]).includes(value)) throw new UsageError('--state 只能是 受理、未受理 或 进行中');
  return value as RunListState;
}

function sinceOf(value: string | undefined): string | null {
  if (value === undefined) return null;
  if (!Number.isFinite(Date.parse(value))) throw new UsageError('--since 要能解析的 ISO 时间');
  return value;
}

function limitOf(value: string | undefined): number {
  if (value === undefined) return RUN_LIST_DEFAULT_LIMIT;
  if (!/^[1-9][0-9]*$/.test(value) || Number(value) > RUN_LIST_MAX_LIMIT) throw new UsageError(`--limit 要 1 到 ${RUN_LIST_MAX_LIMIT} 的整数`);
  return Number(value);
}

async function runListCommand(args: readonly string[], ctx: CliContext, options: CliOptions): Promise<number> {
  const { values } = parse(args, {
    pack: { type: 'string' },
    user: { type: 'string' },
    state: { type: 'string' },
    since: { type: 'string' },
    unknown: { type: 'boolean' },
    limit: { type: 'string' },
    cursor: { type: 'string' },
    json: { type: 'boolean' },
    as: { type: 'string' },
  }, 0);
  const by = await (await tokenRules(options)).viewer(ctx, values.as);
  if (!isAdmin(by)) throw new CliError('只有管理员可以列出运行', '用管理员的操作令牌执行这一条命令');
  const kit = await ctx.records();
  const named = values.user;
  const user = named === undefined ? null : USER_ID.test(named) ? await kit.principals.get(named) : await kit.principals.findByName(named);
  if (named !== undefined && user === null) throw new CliError(`没有用户 ${terminalSafe(named)}`);
  const page = await listRunInventory(kit, by, {
    pack: packIdOf(values.pack),
    user: user?.id ?? null,
    state: stateOf(values.state),
    since: sinceOf(values.since),
    unknown: values.unknown === true,
    limit: limitOf(values.limit),
    cursor: values.cursor ?? null,
  });
  if (values.json === true) {
    ctx.io.stdout(jsonSafe(JSON.stringify({ runs: page.items, next: page.next }, null, 2)));
    return 0;
  }
  for (const line of runListLines(page)) out(ctx.io, line);
  return 0;
}

/**
 * run batch (issue 32, decision 156): the administrator is the runner of the runs started for the objects a file lists. Only a
 * workflow whose requirements are all facts is taken, where start_run computes the result and no model is asked.
 */
async function runBatchCommand(args: readonly string[], ctx: CliContext, options: CliOptions): Promise<number> {
  const { values } = parse(args, {
    pack: { type: 'string' }, slot: { type: 'string' }, from: { type: 'string' }, product: { type: 'string' }, version: { type: 'string' },
    'per-run': { type: 'string' }, concurrency: { type: 'string' }, 'interval-ms': { type: 'string' }, 'failed-out': { type: 'string' }, json: { type: 'boolean' },
  }, 0);
  if (!values.pack || !values.slot || !values.from) throw new UsageError(`用法：${RUN_BATCH_USAGE}`);
  const usage = (message: string) => new UsageError(message);
  const concurrency = boundedOption('--concurrency', values.concurrency, BATCH_DEFAULT_CONCURRENCY, 1, BATCH_MAX_CONCURRENCY, usage);
  const intervalMs = boundedOption('--interval-ms', values['interval-ms'], 0, 0, BATCH_MAX_INTERVAL_MS, usage);
  const perRun = boundedOption('--per-run', values['per-run'], 1, 1, BATCH_MAX_PER_RUN, usage);
  const by = await (await tokenRules(options)).member(ctx);
  if (!isAdmin(by)) throw new CliError('只有管理员可以批量开始运行', '用管理员的操作令牌执行这一条命令');
  const path = (name: string) => isAbsolute(name) ? name : resolve(ctx.io.cwd, name);
  let text: string;
  try { text = await readFile(path(values.from), 'utf8'); }
  catch { throw new CliError(`读不到文件 ${terminalSafe(values.from)}`, '检查路径和读权限；文件里每行写一个外部对象标识'); }
  const objects = objectsOf(text);
  if (!objects.length) throw new CliError('文件里没有外部对象标识', '每行写一个标识，例如 <系统>:<类型>:<编号>；空行和 # 开头的行会跳过');
  if (objects.length > BATCH_MAX_OBJECTS) throw new CliError(`文件里有 ${objects.length} 个对象，一次最多 ${BATCH_MAX_OBJECTS} 个`, '拆成几个文件分批执行');
  let deps: ServerDeps;
  try { deps = await ctx.deps(); }
  catch (error) {
    if (isAssemblyMissing(error)) throw new CliError('run batch 要用运行模块，这个装配模块没有提供', (error as Error).message);
    throw error;
  }
  const workflow = await deps.workflows.forUser(by, values.pack);
  if (workflow === null) throw new CliError(`管理员用不了工作流 ${terminalSafe(values.pack)}`, '检查工作流的名字和版本，以及它是否已发布并分配给这位管理员');
  if (!workflow.requirements.length || !workflow.requirements.every((row) => row.accepted_producer === 'fact'))
    throw new CliError(`工作流 ${terminalSafe(values.pack)} 的结果要等提交，不能批量开始`, '批量开始只用于开始运行时由 Hub 直接算出结果的工作流（全部要求都是事实）；其余工作流由客户端逐个运行并提交');
  const slot = workflow.workflow.inputs.find((input) => input.slot === values.slot);
  if (slot !== undefined && perRun > 1 && slot.many !== true) throw new CliError(`输入槽 ${terminalSafe(values.slot)} 一次只接受一个对象`, '去掉 --per-run，每个对象各开始一次运行');
  if (slot === undefined) throw new CliError(`工作流 ${terminalSafe(values.pack)} 没有输入槽 ${terminalSafe(values.slot)}`, `它的输入槽：${workflow.workflow.inputs.map((input) => input.slot).join('、') || '无'}`);
  const plan = { pack: values.pack, slot: values.slot, ...(values.product === undefined ? {} : { product: values.product }), ...(values.version === undefined ? {} : { version: values.version }), objects, perRun, concurrency, intervalMs };
  const quiet = values.json === true;
  const runs = Math.ceil(objects.length / perRun);
  if (!quiet) out(ctx.io, `开始 ${objects.length} 个对象、${runs} 次运行：工作流 ${plan.pack}，输入槽 ${plan.slot}，每次运行 ${perRun} 个，并发 ${concurrency}，间隔 ${intervalMs} 毫秒；运行者 ${by.name}`);
  const summary = await startBatch(deps.runs.startRun.bind(deps.runs), by, plan, {
    onRow: (row, done) => { if (!quiet) out(ctx.io, row.run === undefined ? `[${done}/${runs}] 没有开始 ${labelOfRow(row)}：${(row.codes ?? []).join('、')}` : `[${done}/${runs}] ${labelOfRow(row)} → 运行 ${row.run}${row.result ? `，结果 ${row.result}` : '，没有结果'}`); },
  });
  const failed = summary.rows.filter((row) => row.run === undefined).flatMap((row) => row.objects);
  if (values['failed-out'] !== undefined && failed.length) {
    try { await writeFile(path(values['failed-out']), `${failed.join('\n')}\n`, { mode: 0o600, flag: 'wx' }); }
    catch { throw new CliError(`写不了文件 ${terminalSafe(values['failed-out'])}`, '换一个还不存在的文件名；没有开始的对象也列在上面的输出里'); }
  }
  if (quiet) ctx.io.stdout(jsonSafe(JSON.stringify(summary, null, 2)));
  else {
    for (const line of batchLines(summary, plan)) out(ctx.io, line);
    if (values['failed-out'] !== undefined && failed.length) out(ctx.io, `没有开始的 ${failed.length} 个对象已写入 ${values['failed-out']}；原因消除后用 --from 这个文件再执行一次`);
  }
  return summary.failed === 0 ? 0 : 1;
}

export async function runCommand(args: readonly string[], ctx: CliContext, options: CliOptions): Promise<number> {
  const [sub, ...rest] = args;
  if (sub === 'list') return runListCommand(rest, ctx, options);
  if (sub === 'batch') return runBatchCommand(rest, ctx, options);
  if (sub === 'request-abandon') {
    const { values, positionals } = parse(rest, { reason: { type: 'string' } }, 1);
    if (!values.reason) throw new UsageError('请用 --reason 说明申请放弃该运行的原因');
    const by = await operatorOf(ctx, options);
    const { runs } = await ctx.deps();
    if (!runs.requestRunAbandon) throw new CliError('该运行服务没有提供管理员放弃申请命令');
    const request = await runs.requestRunAbandon(by, positionals[0], values.reason);
    out(ctx.io, '运行 ' + positionals[0] + ' 的放弃申请记录为 rec:' + request.record + '。');
    if (request.answered_by === null) out(ctx.io, '确认放弃时执行 circle-hub run abandon ' + positionals[0] + ' --answer-request ' + request.record + ' --reason <确认理由>');
    else out(ctx.io, (request.superseded ? '申请已作废，依据为 ' : '申请已作答，回执为 ') + 'rec:' + request.answered_by + '。');
    return 0;
  }
  if(sub==='abandon'){
    const {values,positionals}=parse(rest,{'answer-request':{type:'string'},reason:{type:'string'}},1);
    if(!values['answer-request']||!values.reason)throw new UsageError('需要 --answer-request 和 --reason；此命令管理放弃整个运行，不停止远端执行或解除冻结');
    const by=await (await tokenRules(options)).member(ctx);
    const deps=await ctx.deps();
    if(!deps.runs.abandonRun)throw new CliError('运行管理处置没有接线','由管理员补齐运行服务的 abandonRun 接口后重试');
    const receipt=await deps.runs.abandonRun(by,positionals[0],values['answer-request'],values.reason);
    out(ctx.io,'已记录管理放弃：运行 '+positionals[0]+'；处置来源 rec:'+receipt.decision+'；交付投影 rec:'+receipt.record+(receipt.created?'':'（已有回执，未增写）'));
    out(ctx.io,'技术层只保留来源判定，未重新核验；要求未满足（已放弃）；原效果和冻结记录不改写。');
    return 0;
  }
  if (sub !== 'show') throw new UsageError('run 的子命令是 list、show、request-abandon、abandon 或 batch');
  const { values, positionals } = parse(rest, { json: { type: 'boolean' }, as: { type: 'string' } }, 1);
  const by = await (await tokenRules(options)).viewer(ctx, values.as);
  let deps: ServerDeps;
  try {
    deps = await ctx.deps();
  } catch (error) {
    if (isAssemblyMissing(error)) throw new CliError('run show 要用运行模块，这个装配模块没有提供', (error as Error).message);
    throw error;
  }
  const detail = await deps.runs.getRun(by, positionals[0]);
  if (detail === null) throw new CliError(`没有运行 ${terminalSafe(positionals[0])}`);
  const io = ctx.io;
  if (values.json === true) {
    io.stdout(jsonSafe(JSON.stringify(detail, null, 2)));
    return 0;
  }
  // Item ids and labels come from users' documents, build names from the build site: every line is made safe.
  const run = detail.run;
  out(io, `运行 ${run.run}：工作流 ${run.pack}，开始于 ${run.started_at}`);
  out(io, [run.product && `产品 ${run.product}`, run.version && `版本 ${run.version}`, run.build && `构建 ${run.build}`, run.root && `知识根 ${run.root}`].filter(Boolean).join('，') || '没有锁定产品版本');
  out(io, `条目 ${run.items.length} 个，要求 ${run.requirements.map((r) => r.key).join('、')}`);
  if(detail.management)out(io,'管理状态：已放弃；选择来源 rec:'+detail.management.record+(detail.management.result?'':'；管理投影等待 Hub 自动补齐')) ;
  out(io, `提交 ${detail.submissions.length} 份：${detail.submissions.map((s) => s.acceptance === null ? '未校验（Hub 中断）' : labelOf('acceptance', s.acceptance)).join('、') || '还没有'}`);
  const latest = detail.latest;
  if (latest === null) io.stdout('还没有校验结果');
  else {
    out(io, (latest.result.system_input?'系统交付；':'')+countsLine(latest.result.acceptance, latest.result.acceptance === 'accepted' ? latest.result.partitions : undefined));
    if(latest.result.system_input)out(io,'系统交付输入摘要 '+latest.result.submission+'；来源 '+latest.result.system_input);
    for (const p of DELIVERY_DISPOSITION) for (const item of latest.result.partitions[p]) out(io, `- ${uiLabelOf('delivery_disposition', p)} ${item.item} ${item.label}`);
  }
  return 0;
}

/** Who a health command reads as; administrators only, as `run list`. */
async function healthViewer(ctx: CliContext, options: CliOptions, as: string | undefined): Promise<Principal> {
  const by = await (await tokenRules(options)).viewer(ctx, as);
  if (!isAdmin(by)) throw new CliError('只有管理员可以读运行状况', '用管理员的操作令牌执行这一条命令');
  return by;
}

/** The diagnostic tables are read over a connection of the command's own, as the Hub writes them. */
async function withHealthReader<T>(ctx: CliContext, use: (reader: HealthReader) => Promise<T>): Promise<T> {
  const db = new Database(createPool(ctx.config().database, 1));
  try {
    return await use(healthReader(db));
  } finally {
    await db.end().catch(() => {});
  }
}

export async function healthCommand(args: readonly string[], ctx: CliContext, options: CliOptions): Promise<number> {
  const { values } = parse(args, { since: { type: 'string' }, json: { type: 'boolean' }, as: { type: 'string' } }, 0);
  const now = (options.now ?? (() => new Date()))();
  const since = values.since === undefined ? new Date(now.getTime() - DEFAULT_SINCE_MS) : parseSince(values.since, now);
  if (since === null) throw new UsageError('--since 要写 30m、6h、7d 这样的时长，或 ISO 时间');
  const by = await healthViewer(ctx, options, values.as);
  const summary = await withHealthReader(ctx, (reader) => reader.summary(by, { since }));
  if (values.json === true) {
    ctx.io.stdout(jsonSafe(JSON.stringify(summary, null, 2)));
    return 0;
  }
  for (const line of healthLines(summary)) out(ctx.io, line);
  return 0;
}

export async function crashesCommand(args: readonly string[], ctx: CliContext, options: CliOptions): Promise<number> {
  const { values } = parse(args, { limit: { type: 'string' }, json: { type: 'boolean' }, as: { type: 'string' } }, 0);
  if (values.limit !== undefined && (!/^[1-9][0-9]*$/.test(values.limit) || Number(values.limit) > MAX_EVENT_LIMIT)) throw new UsageError(`--limit 要 1 到 ${MAX_EVENT_LIMIT} 的整数`);
  const limit = values.limit === undefined ? DEFAULT_EVENT_LIMIT : Number(values.limit);
  const by = await healthViewer(ctx, options, values.as);
  const events = await withHealthReader(ctx, (reader) => reader.events(by, { limit }));
  if (values.json === true) {
    ctx.io.stdout(jsonSafe(JSON.stringify(events, null, 2)));
    return 0;
  }
  for (const line of eventLines(events)) out(ctx.io, line);
  return 0;
}

/** A one-time code for /console/setup; refused once an administrator exists (they add users in the console). */
export async function setupCodeCommand(args: readonly string[], ctx: CliContext): Promise<number> {
  parse(args, {}, 0);
  const diagnosis = await diagnoseRecordsSchema(ctx.config());
  if (diagnosis.status === 'unavailable') throw new CliError(diagnosis.problems.join('；'));
  if (diagnosis.status === 'incompatible') {
    const code = await issueRebuildCode(ctx.config().dataDir);
    ctx.io.stdout('本机重建维护码（仅显示一次，不是管理员令牌）：');
    ctx.io.stdout(code);
    ctx.io.stdout('在 /console/rebuild 输入；预览并显式确认后才会归档和初始化，不读取不兼容库的账户');
    return 0;
  }
  const kit = await ctx.records();
  if ((await kit.principals.list()).some((user) => isAdmin(user))) {
    throw new CliError('已经有管理员，不再发设置码', '管理员登录控制台后在“管理”里添加用户、签发令牌；管理员令牌丢了用 circle-hub operator-token reissue');
  }
  const code = await issueSetupCode(ctx.config().dataDir);
  ctx.io.stdout('设置码（24 小时内有效，只显示这一次；再运行一次会作废它）：');
  ctx.io.stdout(code);
  ctx.io.stdout('在浏览器打开控制台的 /console/setup，输入设置码，建立第一位管理员');
  return 0;
}

/**
 * The environment a platform command gets: without the operator token. The platform never acts as a Hub admin, and what it
 * starts inherits what it gets (a deploy's git and npm, whose install scripts would see the token). The name is taken out of
 * the caller's environment too, so no later child of this process sees it.
 */
function platformEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  takeEnvironmentToken(env);
  const { [OPERATOR_TOKEN_VARIABLE]: _token, ...rest } = env;
  return rest;
}

function report(io: CliIo, error: unknown, commands: readonly CliCommand[]): number {
  if (error instanceof UsageError) {
    io.stderr(`错误：${error.message}`);
    io.stderr(usage(commands));
    return 2;
  }
  if (error instanceof HubEnvironmentError || error instanceof HubConfigError) {
    io.stderr(error.message);
    return 1;
  }
  if (error instanceof CliError) {
    io.stderr(`错误：${error.message}`);
    if (error.hint !== null) io.stderr(`处理：${error.hint}`);
    return 1;
  }
  if (error instanceof RecordsError || error instanceof TypeError) {
    io.stderr(`错误：${error.message}`);
    return 1;
  }
  const hint = (error as { hint?: unknown } | null)?.hint;
  io.stderr(`错误：${error instanceof Error ? error.message : String(error)}`);
  if (typeof hint === 'string' && hint.length > 0) io.stderr(`处理：${hint}`);
  return 1;
}

/** This command's own connection for its trace, when it has a configuration to find the database with. */
async function commandTelemetry(options: CliOptions): Promise<Telemetry | null> {
  try {
    const config = loadServerConfig(options.io.env, { command: true });
    if ((await diagnoseRecordsSchema(config)).status !== 'compatible') return null;
    return startTelemetry({ database: config.database, release: readReleaseId(options.appOptions?.codeRoot), environment: await deploymentEnvironment(config.dataDir) });
  } catch {
    return null;
  }
}

/**
 * Runs a command as a trace (B08): its own, written before main returns, in a CLI process; a step of what the process is
 * doing where a trace sink is already there (a console action in `serve`). Observation never changes a command: without a
 * configuration it runs untraced, and a write that fails costs only its row.
 */
async function traced(options: CliOptions, command: string, run: () => Promise<number>): Promise<number> {
  const name = commandStep(command);
  const observed = async (): Promise<number> => {
    const code = await run();
    if (code !== 0) setTraceStatus('error', `退出码 ${code}`);
    return code;
  };
  const inTrace = (): Promise<number> => (tracing() ? step(name, observed) : startTrace({ name, origin: 'cli' }, observed));
  if (traceSinkInstalled()) return inTrace();
  const telemetry = await commandTelemetry(options);
  if (telemetry === null) return run();
  try {
    return await inTrace();
  } finally {
    await telemetry.close();
  }
}

const processIo = (): CliIo => ({
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
  env: process.env,
  cwd: process.cwd(),
});

/** Runs one command and resolves with its exit code: 0 ok, 1 failure, 2 usage (platform status commands may give 3). */
export async function main(argv: readonly string[] = process.argv.slice(2), overrides: Partial<CliOptions> = {}): Promise<number> {
  const options: CliOptions = { ...overrides, io: overrides.io ?? processIo() };
  const io = options.io;
  const [command, ...rest] = argv;
  let loaded: Promise<AssemblyModule> | undefined;
  const assembly = () => (loaded ??= (options.assembly ?? (() => import('./assemble.ts') as Promise<AssemblyModule>))());
  const local = new Map(registry);
  const commands = () => [...local.values()];
  try {
    assertNoRetiredEnvironment(io.env);
  } catch (error) {
    return report(io, error, []);
  }
  if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
    try {
      const module = await assembly();
      module.registerCommands?.(registerInto(local));
    } catch (error) {
      if (!isAssemblyMissing(error)) return report(io, error, commands());
    }
    io.stdout(usage(commands()));
    return command === undefined ? 2 : 0;
  }
  if (command === 'reset') {
    try { return await (await import('./cli-reset.ts')).dispatchReset(rest, options); }
    catch (error) { return report(io, error, commands()); }
  }
  if (isPlatformCommand(command)) {
    const platformIo = { stdout: io.stdout, stderr: io.stderr, env: platformEnvironment(io.env), cwd: io.cwd, allowVariables: [OPERATOR_TOKEN_VARIABLE], ...(overrides.io === undefined ? { keyPipe: liveKeyPipe() } : {}) };
    const registered = platformCommands(platformIo).find(entry => entry.name === command)!;
    return traced(options, command, () => registered.run(rest));
  }
  if (command === 'serve') return serve(rest, options);
  const ctx = contextFor(options, assembly);
  return traced(options, command, async () => {
    try {
      const builtIn = BUILTIN_COMMANDS.find(entry => entry.name === command)?.handler;
      if (builtIn !== undefined) return await builtIn(rest, ctx, options);
      if (!local.has(command)) {
        const module = await assembly();
        module.registerCommands?.(registerInto(local));
      }
      const registered = local.get(command);
      if (registered !== undefined) return await registered.run(rest, ctx);
      if (RESERVED_COMMANDS.includes(command)) {
        throw new CliError(`命令 ${command} 由装配模块注册（默认的 hub/server/assemble.ts 注册 ${RESERVED_COMMANDS.join('、')}），这个装配模块没有注册它`);
      }
      throw new UsageError(`未知命令：${command}`);
    } catch (error) {
      return report(io, error, commands());
    } finally {
      await ctx.close().catch(() => {});
    }
  });
}

/** A register function that adds to one invocation's command table with the same checks as registerCommand. */
function registerInto(local: Map<string, CliCommand>): RegisterCommand {
  return (command) => {
    if (typeof command?.name !== 'string' || !COMMAND_NAME.test(command.name) || typeof command.run !== 'function') throw new TypeError('a command has a lowercase name and a run function');
    if (BUILT_IN.has(command.name) || isPlatformCommand(command.name)) throw new Error(`命令 ${command.name} 是内置命令，不能替换`);
    if (!local.has(command.name)) local.set(command.name, command);
  };
}
