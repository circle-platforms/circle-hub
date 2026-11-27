// Personal bot management, v2 conversation/approval operations, encrypted session sync, session sharing, and member secret sync contracts.
import { z } from 'zod';
import { BotMessageRoleSchema, BotModelProtocolSchema } from '../generated/vocabulary.ts';
import { IsoTime, Sha256, UserId } from './common.ts';

export const BOT_MANAGEMENT_SCHEMA = 'bot-management@1';
export const ENCRYPTED_BLOB_SCHEMA = 'encrypted-blob@1';
export const BOT_CHAT_OPERATION_V2_SCHEMA = 'bot-chat-operation@2';
export const BOT_SESSION_SYNC_SCHEMA = 'bot-session-sync@1';
export const BOT_SESSION_SHARE_SCHEMA = 'bot-session-share@1';
export const BOT_MEMBER_SECRET_SCHEMA = 'bot-member-secret@1';

export const BotEnabledScopeSchema = z.enum(['all', 'selected']);
export type BotEnabledScope = z.infer<typeof BotEnabledScopeSchema>;

export const BotApprovalModeSchema = z.enum(['auto', 'manual']);
export type BotApprovalMode = z.infer<typeof BotApprovalModeSchema>;

export const BotConversationOriginSchema = z.enum(['bot', 'local']);
export type BotConversationOrigin = z.infer<typeof BotConversationOriginSchema>;

export const BotConversationStatusSchema = z.enum([
  'idle',
  'queued',
  'running',
  'awaiting_decision',
  'interrupted',
  'done',
]);
export type BotConversationStatus = z.infer<typeof BotConversationStatusSchema>;

export const BotDecisionActionSchema = z.enum(['allow_once', 'allow_session', 'deny', 'answer']);
export type BotDecisionAction = z.infer<typeof BotDecisionActionSchema>;

export const BotManagementState = z.strictObject({
  schema: z.literal(BOT_MANAGEMENT_SCHEMA),
  model: z.strictObject({
    configured: z.boolean(),
    name: z.string().min(1).max(256).optional(),
    protocol: BotModelProtocolSchema.optional(),
    model: z.string().min(1).max(256).optional(),
    family: z.string().min(1).max(256).optional(),
    endpoint: z.url().max(2048).optional(),
  }),
  concurrency_limit: z.number().int().min(1).max(64),
  enabled_scope: BotEnabledScopeSchema,
  enabled_users: z.array(UserId).max(10000),
  queue: z
    .strictObject({
      running: z.number().int().nonnegative(),
      waiting: z.number().int().nonnegative(),
    })
    .optional(),
});
export type BotManagementState = z.infer<typeof BotManagementState>;

/** Client-side AEAD envelope (AES-256-GCM); Hub never holds plaintext or member-sync master keys. */
export const EncryptedBlob = z.strictObject({
  schema: z.literal(ENCRYPTED_BLOB_SCHEMA),
  alg: z.literal('A256GCM'),
  kid: z.string().min(1).max(128),
  iv: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
  tag: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
  aad: z.string().min(1).max(512),
  ciphertext: z.string().min(1).max(16 * 1024 * 1024).regex(/^[A-Za-z0-9_-]+$/),
});
export type EncryptedBlob = z.infer<typeof EncryptedBlob>;

export const BotFileDescriptor = z.strictObject({
  sha256: Sha256,
  size: z.number().int().min(0).max(100 * 1024 * 1024),
  name: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[^/\\\p{Cc}]+$/u)
    .refine((value) => value !== '.' && value !== '..'),
});
export type BotFileDescriptor = z.infer<typeof BotFileDescriptor>;

export const ChatOperationV2 = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('discover') }),
  z.strictObject({
    action: z.literal('list_conversations'),
    query: z.string().max(256).optional(),
    mindmap: z.string().max(256).optional(),
    cursor: z.string().max(512).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  z.strictObject({
    action: z.literal('history'),
    conversation: z.uuid(),
    after: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    subscribe: z.boolean().optional(),
  }),
  z.strictObject({
    action: z.literal('send'),
    conversation: z.uuid(),
    request: z.uuid(),
    replyTo: z.uuid().optional(),
    text: z.string().max(16000),
    files: z.array(BotFileDescriptor).max(8).optional(),
    mode: BotApprovalModeSchema.optional(),
  }),
  z.strictObject({ action: z.literal('new'), request: z.uuid(), mode: BotApprovalModeSchema.optional() }),
  z.strictObject({ action: z.literal('stop'), conversation: z.uuid(), request: z.uuid() }),
  z.strictObject({
    action: z.literal('set_mode'),
    conversation: z.uuid(),
    mode: BotApprovalModeSchema,
  }),
  z.strictObject({
    action: z.literal('decide'),
    conversation: z.uuid(),
    interactionId: z.string().min(1).max(128),
    decision: BotDecisionActionSchema,
    answers: z.record(z.string().min(1), z.union([z.string(), z.array(z.string())])).optional(),
  }),
  z.strictObject({
    action: z.literal('queue_status'),
    conversation: z.uuid().optional(),
  }),
]);
export type ChatOperationV2 = z.infer<typeof ChatOperationV2>;

export const BotSessionSyncEntry = z.strictObject({
  schema: z.literal(BOT_SESSION_SYNC_SCHEMA),
  sessionId: z.string().min(1).max(128),
  seq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  origin: BotConversationOriginSchema,
  originDeviceLabel: z.string().max(200).default(''),
  blindMindmapTags: z.array(z.string().min(1).max(128)).max(64).default([]),
  startedAt: IsoTime,
  updatedAt: IsoTime,
  ciphertextEnvelope: EncryptedBlob,
});
export type BotSessionSyncEntry = z.infer<typeof BotSessionSyncEntry>;

export const SharedSessionMessage = z.strictObject({
  role: BotMessageRoleSchema,
  text: z.string().max(64000),
  at: IsoTime.optional(),
});

/** Explicitly sanitized session snapshot shared to public space (`team`) or a specific member (`user`). */
export const SharedSessionSnapshot = z.strictObject({
  schema: z.literal(BOT_SESSION_SHARE_SCHEMA),
  shareId: z.string().min(1).max(128),
  sourceSessionId: z.string().min(1).max(128),
  owner: UserId,
  audience: z.enum(['team', 'user']),
  recipient: UserId.optional(),
  title: z.string().min(1).max(300),
  mindmapId: z.string().min(1).max(256).optional(),
  references: z.array(z.string().min(1).max(600)).max(200).optional(),
  messages: z.array(SharedSessionMessage).min(1).max(500),
  createdAt: IsoTime,
}).refine(
  (row) => (row.audience === 'team' && row.recipient === undefined) || (row.audience === 'user' && row.recipient !== undefined),
  'team shares have no recipient while user shares require one',
);
export type SharedSessionSnapshot = z.infer<typeof SharedSessionSnapshot>;

export const MEMBER_SECRET_NAME = /^[A-Z_][A-Z0-9_]{0,127}$/;

export const MemberSecretEnvelope = z.strictObject({
  schema: z.literal(BOT_MEMBER_SECRET_SCHEMA),
  name: z.string().regex(MEMBER_SECRET_NAME, 'uppercase environment secret identifier'),
  updatedAt: IsoTime,
  envelope: EncryptedBlob,
});
export type MemberSecretEnvelope = z.infer<typeof MemberSecretEnvelope>;

export const BOT_SCHEMAS: Record<string, z.ZodType> = {
  [BOT_MANAGEMENT_SCHEMA]: BotManagementState,
  [ENCRYPTED_BLOB_SCHEMA]: EncryptedBlob,
  [BOT_SESSION_SYNC_SCHEMA]: BotSessionSyncEntry,
  [BOT_SESSION_SHARE_SCHEMA]: SharedSessionSnapshot,
  [BOT_MEMBER_SECRET_SCHEMA]: MemberSecretEnvelope,
};
