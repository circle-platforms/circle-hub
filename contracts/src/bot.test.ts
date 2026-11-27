import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MODEL_VERSION, PROTOCOL_CODES } from '../generated/protocol.ts';
import { SCHEMA_REGISTRY } from './index.ts';
import {
  BOT_MANAGEMENT_SCHEMA,
  BOT_MEMBER_SECRET_SCHEMA,
  BOT_SCHEMAS,
  BOT_SESSION_SHARE_SCHEMA,
  BOT_SESSION_SYNC_SCHEMA,
  BotManagementState,
  BotSessionSyncEntry,
  ChatOperationV2,
  ENCRYPTED_BLOB_SCHEMA,
  EncryptedBlob,
  MemberSecretEnvelope,
  SharedSessionSnapshot,
} from './bot.ts';

const SAMPLE_USER = 'usr_01arzte2b0dy6pj8cd4avj118r';
const SAMPLE_PEER = 'usr_01arzte2b0dy6pj8cd4avj118s';
const SAMPLE_UUID = '01950e6e-7c00-7000-8000-000000000001';

const sampleBlob = {
  schema: ENCRYPTED_BLOB_SCHEMA,
  alg: 'A256GCM' as const,
  kid: 'k_member_01',
  iv: 'AAAAAAAAAAAA',
  tag: 'AAAAAAAAAAAAAAAA',
  aad: `${SAMPLE_USER}:session:sess-1:1`,
  ciphertext: 'AQIDBAUGBwgJCgsMDQ4PEA',
};

test('model 95 registers new bot/channel codes and Batch 5 schemas in SCHEMA_REGISTRY', () => {
  assert.ok(MODEL_VERSION >= 95);
  for (const code of ['CHANNEL_IDENTITY_UNBOUND', 'BOT_MODEL_QUOTA_EXHAUSTED', 'BOT_MODEL_AUTH_FAILED'] as const) {
    assert.ok(code in PROTOCOL_CODES, code);
  }
  for (const [id, schema] of Object.entries(BOT_SCHEMAS)) {
    assert.equal(SCHEMA_REGISTRY[id], schema, id);
  }
});

test('Batch 5 bot contracts validate strict positive shapes and reject unknown keys', () => {
  const management = BotManagementState.parse({
    schema: BOT_MANAGEMENT_SCHEMA,
    model: { configured: true, name: 'assistant', protocol: 'anthropic', model: 'synthetic-model', endpoint: 'https://192.0.2.50/v1' },
    concurrency_limit: 4,
    enabled_scope: 'selected',
    enabled_users: [SAMPLE_USER],
    queue: { running: 1, waiting: 2 },
  });
  assert.equal(management.enabled_scope, 'selected');
  assert.equal(BotManagementState.safeParse({ ...management, extra: 1 }).success, false);

  assert.equal(EncryptedBlob.parse(sampleBlob).alg, 'A256GCM');
  assert.equal(EncryptedBlob.safeParse({ ...sampleBlob, alg: 'HS256' }).success, false);

  assert.equal(
    ChatOperationV2.parse({ action: 'decide', conversation: SAMPLE_UUID, interactionId: 'int-1', decision: 'allow_once' }).action,
    'decide',
  );
  assert.equal(ChatOperationV2.safeParse({ action: 'set_mode', conversation: SAMPLE_UUID, mode: 'other' }).success, false);

  assert.equal(
    BotSessionSyncEntry.parse({
      schema: BOT_SESSION_SYNC_SCHEMA,
      sessionId: 'sess-1',
      seq: 3,
      origin: 'local',
      originDeviceLabel: 'Workstation',
      blindMindmapTags: ['tag_a'],
      startedAt: '2026-11-28T00:00:00.000Z',
      updatedAt: '2026-11-28T00:05:00.000Z',
      ciphertextEnvelope: sampleBlob,
    }).sessionId,
    'sess-1',
  );

  const shared = SharedSessionSnapshot.parse({
    schema: BOT_SESSION_SHARE_SCHEMA,
    shareId: 'shr-1',
    sourceSessionId: 'sess-1',
    owner: SAMPLE_USER,
    audience: 'user',
    recipient: SAMPLE_PEER,
    title: '合成会话快照',
    messages: [{ role: 'user', text: '编译脑图' }],
    createdAt: '2026-11-28T00:10:00.000Z',
  });
  assert.equal(shared.recipient, SAMPLE_PEER);
  assert.equal(
    SharedSessionSnapshot.safeParse({ ...shared, audience: 'team' }).success,
    false,
    'team share must omit recipient',
  );

  assert.equal(
    MemberSecretEnvelope.parse({
      schema: BOT_MEMBER_SECRET_SCHEMA,
      name: 'JUMP_PASS',
      updatedAt: '2026-11-28T00:12:00.000Z',
      envelope: sampleBlob,
    }).name,
    'JUMP_PASS',
  );
  assert.equal(
    MemberSecretEnvelope.safeParse({
      schema: BOT_MEMBER_SECRET_SCHEMA,
      name: 'bad-name',
      updatedAt: '2026-11-28T00:12:00.000Z',
      envelope: sampleBlob,
    }).success,
    false,
  );
});
