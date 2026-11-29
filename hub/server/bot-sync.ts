// Authenticated member endpoints for encrypted session sync, sanitized session sharing, and encrypted local secret sync
// (`/api/bot/v1/sessions*`, `/api/bot/v1/member-secrets*`). Hub never inspects ciphertext or stores member sync keys.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import {
  BotConversationOriginSchema,
  BotSessionSyncEntry,
  MemberSecretEnvelope,
  MEMBER_SECRET_NAME,
  SharedSessionSnapshot,
} from '../../contracts/src/bot.ts';
import { IsoTime, UserId } from '../../contracts/src/common.ts';
import { ConflictError, type Principal } from '../records/api.ts';
import type { ServerDeps } from './api.ts';
import { authenticateAccessOnly, botError, CONSOLE_SESSION_REFUSED, sendBotJson } from './access-auth.ts';
import { isBotEnabledForPrincipal, maskVaultSecrets } from './personal-bot.ts';
import { mediaTypeOf, readBody, type BodyBudget } from './http.ts';

export const botSessionsPath = '/api/bot/v1/sessions';
export const botSessionSharesPath = '/api/bot/v1/sessions/shares';
export const botMemberSecretsPath = '/api/bot/v1/member-secrets';

const MAX_SYNC_BODY_BYTES = 2 * 1024 * 1024;

/**
 * How many sealed copies of his saved secrets one member may keep here, and how large they may be together. They travel in every
 * frame the Hub hands the bot host for him, and the host refuses a frame over 128 KiB: a member whose copies outgrew that would
 * have a bot that answers nothing.
 */
export const MAX_MEMBER_SECRETS = 256;
export const MAX_MEMBER_SECRETS_BYTES = 96 * 1024;

const CreateShareInput = z.strictObject({
  shareId: z.string().min(1).max(128).optional(),
  sourceSessionId: z.string().min(1).max(128),
  audience: z.enum(['team', 'user']),
  recipient: UserId.optional(),
  title: z.string().min(1).max(300),
  mindmapId: z.string().min(1).max(256).optional(),
  references: z.array(z.string().min(1).max(600)).max(200).optional(),
  messages: SharedSessionSnapshot.shape.messages,
});

async function requireMemberAccessToken(
  req: IncomingMessage,
  res: ServerResponse,
  deps: ServerDeps,
): Promise<Principal | null> {
  const access = await authenticateAccessOnly(deps.records.principals, req.headers.authorization ?? null);
  if (!access.ok) {
    req.resume();
    if (access.reason === 'console_session') {
      sendBotJson(res, 403, botError('BOT_CLIENT_FORBIDDEN', '控制台登录凭证不能用于此入口', '请使用访问令牌'));
      return null;
    }
    sendBotJson(res, 401, botError('BOT_UNAUTHENTICATED'), { 'www-authenticate': 'Bearer' });
    return null;
  }
  return access.principal;
}

async function readSyncJson(
  req: IncomingMessage,
  res: ServerResponse,
  hold: ReturnType<BodyBudget['hold']>,
): Promise<unknown | undefined> {
  if (mediaTypeOf(req) !== 'application/json') {
    req.resume();
    sendBotJson(res, 415, botError('BOT_INVALID_REQUEST', '需要 JSON', '请将 Content-Type 设为 application/json 后重试'));
    return undefined;
  }
  const read = await readBody(req, MAX_SYNC_BODY_BYTES, hold);
  if (!read.ok) {
    if (res.headersSent || res.writableEnded || res.destroyed) return undefined;
    if (read.reason === 'busy') {
      sendBotJson(res, 503, botError('BOT_UPSTREAM_UNAVAILABLE', '当前同步服务负载较高', '请稍后重试'));
    } else if (read.reason === 'too_large') {
      sendBotJson(res, 413, botError('BOT_INVALID_REQUEST', '同步请求体超过 2 MiB 上限', '请拆分较长会话后重试'));
    } else {
      sendBotJson(res, 400, botError('BOT_INVALID_REQUEST', '请求体读取未完成', '请保持连接完整后重试'));
    }
    return undefined;
  }
  try {
    return JSON.parse(read.bytes.toString('utf8'));
  } catch {
    sendBotJson(res, 400, botError('BOT_INVALID_REQUEST', 'JSON 格式无效', '请发送合法的 JSON 请求体后重试'));
    return undefined;
  }
}

export async function handleBotSessions(
  req: IncomingMessage,
  res: ServerResponse,
  deps: ServerDeps,
  budget: BodyBudget,
  url: URL,
): Promise<void> {
  const principal = await requireMemberAccessToken(req, res, deps);
  if (!principal) return;
  const botStore = deps.records.bot;
  if (!botStore) {
    req.resume();
    return sendBotJson(res, 503, botError('BOT_UPSTREAM_UNAVAILABLE', '会话同步存储未初始化', '请管理员完成数据库迁移后重试'));
  }
  const rest = url.pathname.slice(botSessionsPath.length);
  if (rest === '/shares' || rest.startsWith('/shares/')) {
    const shareId = rest === '/shares' ? null : decodeURIComponent(rest.slice('/shares/'.length));
    if (req.method === 'GET' && shareId === null) {
      req.resume();
      const shares = await botStore.listSharesFor(principal.id);
      return sendBotJson(res, 200, { shares });
    }
    if (req.method === 'GET' && shareId !== null) {
      req.resume();
      const share = await botStore.getShare(principal.id, shareId);
      if (!share) return sendBotJson(res, 404, botError('BOT_NOT_FOUND', '没有找到可读取的分享快照', '请核对分享编号与访问权限'));
      return sendBotJson(res, 200, { share });
    }
    if (req.method === 'DELETE' && shareId !== null) {
      req.resume();
      const revoked = await botStore.revokeShare(principal.id, shareId);
      if (!revoked) return sendBotJson(res, 404, botError('BOT_NOT_FOUND', '没有找到可撤回的分享快照', '仅分享发起人可撤回已分享快照'));
      return sendBotJson(res, 200, { revoked: true, shareId });
    }
    if (req.method === 'POST' && shareId === null) {
      const hold = budget.hold();
      try {
        const input = await readSyncJson(req, res, hold);
        if (input === undefined) return;
        const parsed = CreateShareInput.safeParse(input);
        if (!parsed.success) {
          return sendBotJson(res, 400, botError('BOT_INVALID_REQUEST', '分享快照格式无效', '请核对分享对象与脱敏消息字段后重试'));
        }
        const rawText = JSON.stringify({ title: parsed.data.title, messages: parsed.data.messages });
        if ((await maskVaultSecrets(deps.records.vault, rawText)) !== rawText) {
          return sendBotJson(res, 400, botError('BOT_INVALID_REQUEST', '分享内容不得包含系统密钥', '请先脱敏移除凭据片段后再分享'));
        }
        const now = (deps.now?.() ?? new Date()).toISOString();
        const candidate = SharedSessionSnapshot.safeParse({
          schema: 'bot-session-share@1',
          shareId: parsed.data.shareId ?? crypto.randomUUID(),
          sourceSessionId: parsed.data.sourceSessionId,
          owner: principal.id,
          audience: parsed.data.audience,
          ...(parsed.data.recipient ? { recipient: parsed.data.recipient } : {}),
          title: parsed.data.title,
          ...(parsed.data.mindmapId ? { mindmapId: parsed.data.mindmapId } : {}),
          ...(parsed.data.references ? { references: parsed.data.references } : {}),
          messages: parsed.data.messages,
          createdAt: now,
        });
        if (!candidate.success) {
          return sendBotJson(res, 400, botError('BOT_INVALID_REQUEST', '分享目标成员或结构无效', '团队分享不填 recipient，指定成员分享须填写有效成员编号'));
        }
        try {
          const share = await botStore.createShare(principal.id, candidate.data);
          return sendBotJson(res, 200, { share });
        } catch (error) {
          if (error instanceof ConflictError) {
            return sendBotJson(res, 409, botError('BOT_CONFLICT', error.message, '请核对分享编号或接收成员状态后重试'));
          }
          throw error;
        }
      } finally {
        hold.release();
      }
    }
    req.resume();
    return sendBotJson(res, 405, botError('BOT_INVALID_REQUEST', '不支持的分享请求方法', '请使用 GET、POST 或 DELETE'));
  }

  const sessionId = rest === '' || rest === '/' ? null : decodeURIComponent(rest.slice(1));
  if (req.method === 'GET' && sessionId === null) {
    req.resume();
    const originRaw = url.searchParams.get('origin');
    const fromRaw = url.searchParams.get('from');
    const toRaw = url.searchParams.get('to');
    const mindmapTag = url.searchParams.get('mindmap_tag') ?? undefined;
    const query = url.searchParams.get('q') ?? undefined;
    const limitRaw = url.searchParams.get('limit');
    if (originRaw !== null && !BotConversationOriginSchema.safeParse(originRaw).success) {
      return sendBotJson(res, 400, botError('BOT_INVALID_REQUEST', 'origin 参数无效', '只允许 bot 或 local'));
    }
    if ((fromRaw !== null && !IsoTime.safeParse(fromRaw).success) || (toRaw !== null && !IsoTime.safeParse(toRaw).success)) {
      return sendBotJson(res, 400, botError('BOT_INVALID_REQUEST', '时间筛选参数无效', '请使用 ISO-8601 时间格式'));
    }
    const limit = limitRaw === null ? 50 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      return sendBotJson(res, 400, botError('BOT_INVALID_REQUEST', 'limit 参数无效', 'limit 须为 1 到 200 的整数'));
    }
    const sessions = await botStore.listSessions(principal.id, {
      ...(originRaw !== null ? { origin: BotConversationOriginSchema.parse(originRaw) } : {}),
      ...(fromRaw !== null ? { from: fromRaw } : {}),
      ...(toRaw !== null ? { to: toRaw } : {}),
      ...(mindmapTag ? { mindmap_tag: mindmapTag } : {}),
      ...(query ? { query } : {}),
      limit,
    });
    return sendBotJson(res, 200, { sessions });
  }
  if (req.method === 'GET' && sessionId !== null) {
    req.resume();
    const session = await botStore.getSession(principal.id, sessionId);
    if (!session) return sendBotJson(res, 404, botError('BOT_NOT_FOUND', '没有找到该同步会话', '请确认当前成员拥有该会话后再试'));
    return sendBotJson(res, 200, { session });
  }
  if (req.method === 'DELETE' && sessionId !== null) {
    req.resume();
    const deleted = await botStore.deleteSession(principal.id, sessionId);
    if (!deleted) return sendBotJson(res, 404, botError('BOT_NOT_FOUND', '没有找到可删除的同步会话', '请确认会话编号是否正确'));
    return sendBotJson(res, 200, { deleted: true, sessionId });
  }
  if (req.method === 'PUT') {
    const hold = budget.hold();
    try {
      const input = await readSyncJson(req, res, hold);
      if (input === undefined) return;
      const bodyObj = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
      const merged = bodyObj && sessionId && bodyObj.sessionId === undefined ? { ...bodyObj, sessionId } : bodyObj;
      const parsed = BotSessionSyncEntry.safeParse(merged);
      if (!parsed.success || (sessionId && parsed.data.sessionId !== sessionId)) {
        return sendBotJson(res, 400, botError('BOT_INVALID_REQUEST', '加密会话载荷格式无效', '请核对 encrypted-blob@1 密文信封与必填字段后重试'));
      }
      try {
        const saved = await botStore.putSession(principal.id, parsed.data);
        return sendBotJson(res, 200, saved);
      } catch (error) {
        if (error instanceof ConflictError) {
          return sendBotJson(res, 409, botError('BOT_CONFLICT', error.message, '请先拉取最新密文记录后再增量同步'));
        }
        throw error;
      }
    } finally {
      hold.release();
    }
  }
  req.resume();
  return sendBotJson(res, 405, botError('BOT_INVALID_REQUEST', '不支持的会话请求方法', '请使用 GET、PUT 或 DELETE'));
}

export async function handleBotMemberSecrets(
  req: IncomingMessage,
  res: ServerResponse,
  deps: ServerDeps,
  budget: BodyBudget,
  url: URL,
): Promise<void> {
  const principal = await requireMemberAccessToken(req, res, deps);
  if (!principal) return;
  const botStore = deps.records.bot;
  if (!botStore) {
    req.resume();
    return sendBotJson(res, 503, botError('BOT_UPSTREAM_UNAVAILABLE', '成员秘密存储未初始化', '请管理员完成数据库迁移后重试'));
  }
  const rest = url.pathname.slice(botMemberSecretsPath.length);
  const name = rest === '' || rest === '/' ? null : decodeURIComponent(rest.slice(1));
  if (req.method === 'GET' && name === null) {
    req.resume();
    const secrets = await botStore.listSecrets(principal.id);
    return sendBotJson(res, 200, { secrets });
  }
  if (req.method === 'DELETE' && name !== null) {
    req.resume();
    if (!MEMBER_SECRET_NAME.test(name)) {
      return sendBotJson(res, 400, botError('BOT_INVALID_REQUEST', '秘密名称格式无效', '仅支持大写字母、数字与下划线'));
    }
    const deleted = await botStore.deleteSecret(principal.id, name);
    if (!deleted) return sendBotJson(res, 404, botError('BOT_NOT_FOUND', '没有找到该成员加密秘密', '请核对秘密名称后重试'));
    return sendBotJson(res, 200, { deleted: true, name });
  }
  if (req.method === 'PUT') {
    // The copies are for his bot: a member for whom the bot is not enabled keeps none here (he can still list and remove what he kept)
    if (!(await isBotEnabledForPrincipal(deps, principal.id))) {
      req.resume();
      return sendBotJson(res, 503, botError('BOT_DISABLED', '机器人尚未启用', '请管理员在控制台「Bot 管理」页配置模型并启用当前成员后重试'));
    }
    const hold = budget.hold();
    try {
      const input = await readSyncJson(req, res, hold);
      if (input === undefined) return;
      const bodyObj = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
      const merged = bodyObj && name && bodyObj.name === undefined ? { ...bodyObj, name } : bodyObj;
      const parsed = MemberSecretEnvelope.safeParse(merged);
      if (!parsed.success || (name && parsed.data.name !== name)) {
        return sendBotJson(res, 400, botError('BOT_INVALID_REQUEST', '成员秘密密文信封格式无效', '秘密名称须为大写标识符并携带 encrypted-blob@1 密文信封'));
      }
      // What he keeps after this one, the copy of the same name replaced: bounded in number and in size
      const others = (await botStore.listSecrets(principal.id)).filter((one) => one.name !== parsed.data.name);
      const bytes = [...others, parsed.data].reduce((sum, one) => sum + Buffer.byteLength(JSON.stringify(one)), 0);
      if (others.length >= MAX_MEMBER_SECRETS || bytes > MAX_MEMBER_SECRETS_BYTES) {
        return sendBotJson(
          res,
          413,
          botError(
            'BOT_INVALID_REQUEST',
            `成员秘密的密文副本超过上限（最多 ${MAX_MEMBER_SECRETS} 份，合计 ${MAX_MEMBER_SECRETS_BYTES / 1024} KiB）`,
            '请删除不再使用的密文副本，或缩短过长的秘密后重试',
          ),
        );
      }
      const saved = await botStore.putSecret(principal.id, parsed.data);
      return sendBotJson(res, 200, saved);
    } finally {
      hold.release();
    }
  }
  req.resume();
  return sendBotJson(res, 405, botError('BOT_INVALID_REQUEST', '不支持的成员秘密请求方法', '请使用 GET、PUT 或 DELETE'));
}

export { CONSOLE_SESSION_REFUSED };
