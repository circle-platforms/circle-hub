import '../testing/own-folder.ts';
// circle-hub original export: what an administrator may take out. A member's own original is his alone until he shares it with
// the administrator (the owner's decision of 2026-11-29); a held original is the administrator's unless it is one member's capture.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Principal, SourceArtifact } from '../records/api.ts';
import { originalCommand } from './cli-admin.ts';
import type { Session } from './cli-session.ts';
import { CliError } from './errors.ts';

const admin: Principal = { id: 'usr_' + 'a'.repeat(26), name: '合成管理员', role: 'admin' };
const member = 'usr_' + 'b'.repeat(26);
const sha = 'c'.repeat(64);
const bytes = Buffer.from('合成成员自己的原文');

/** A stored capture: only what the export looks at. */
function capture(digest: string, options: { tier?: 'model_readable' | 'retain_only'; admins?: boolean; origin?: 'upload' | 'read' } = {}): SourceArtifact {
  const admins = options.admins ?? false;
  return { digest, kind: 'source_artifact', schema: 'source_artifact@1', body: { sha256: sha, read_tier: options.tier ?? 'model_readable', origin: options.origin === 'read' ? { read: { object: 'synthetic:doc:1', resource: null, action: null } } : { upload: { session: null, message: null } }, author: { user: options.origin === 'read' ? null : member, declared: null }, visibility: { readers: [member], admins, packs: [], shareable: false } } } as unknown as SourceArtifact;
}

function fixture(options: { records: SourceArtifact[]; readable?: (digest: string) => boolean; shared?: (digest: string) => boolean; privateRun?: (digest: string) => boolean }) {
  const asked: unknown[][] = [];
  let spaceAsked = 0;
  const session = {
    viewer: async () => admin,
    out: () => {},
    records: async () => ({ artifacts: { records: async () => options.records, canRead: async (_by: Principal, record: SourceArtifact) => options.readable?.(record.digest) ?? false, isPrivateMemberArtifact: async (digest: string) => options.privateRun?.(digest) ?? false, trustedBytes: async () => bytes } }),
    hub: async () => { spaceAsked++; return { knowledge: { spaces: { mayReadSource: async (...args: unknown[]) => { asked.push(args); return options.shared?.(args[4] as string) ?? false; } } } }; },
  };
  return { session: session as unknown as Session, asked, spaceAsked: () => spaceAsked };
}

async function exportTo(session: Session): Promise<{ written: Buffer | null; refusal: unknown }> {
  const directory = await mkdtemp(join(tmpdir(), 'circle-hub-original-export-'));
  try {
    const target = join(directory, 'out');
    let refusal: unknown = null;
    try { await originalCommand(session, ['export', sha, '--out', target]); } catch (error) { refusal = error; }
    return { written: await readFile(target).catch(() => null), refusal };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test('a member\'s own original that nobody shared with the administrator is refused as an original the Hub does not have, and nothing is written', async () => {
  const f = fixture({ records: [capture('r1')] });
  const { written, refusal } = await exportTo(f.session);
  assert.ok(refusal instanceof CliError && refusal.message === 'Hub 没有保存这份原件', String(refusal));
  assert.equal(written, null);
});

test('the same original is exported once the member shared it with the administrator, by the knowledge space\'s own rule for exactly that capture', async () => {
  const f = fixture({ records: [capture('r1'), capture('r2')], shared: (digest) => digest === 'r2' });
  const { written, refusal } = await exportTo(f.session);
  assert.equal(refusal, null, String(refusal));
  assert.deepEqual(written, bytes);
  assert.deepEqual(f.asked, [[admin, sha, undefined, 'model', 'r1'], [admin, sha, undefined, 'model', 'r2']]);
});

test('an original the administrator may read is exported without asking the knowledge space, which assembles nothing', async () => {
  const f = fixture({ records: [capture('r1', { admins: true })], readable: () => true });
  const { written, refusal } = await exportTo(f.session);
  assert.equal(refusal, null, String(refusal));
  assert.deepEqual(written, bytes);
  assert.equal(f.spaceAsked(), 0);
});

test('a held original (retain_only) is the administrator\'s to take out, unless it is a member\'s own capture or belongs to a private run', async () => {
  const shared = capture('held', { tier: 'retain_only', admins: true, origin: 'read' });
  assert.deepEqual((await exportTo(fixture({ records: [shared] }).session)).written, bytes, 'a held read of a shared system');
  const personalUpload = capture('own', { tier: 'retain_only', admins: false });
  const { written, refusal } = await exportTo(fixture({ records: [personalUpload] }).session);
  assert.ok(refusal instanceof CliError, 'a held upload that is a member\'s own capture');
  assert.equal(written, null);
  assert.equal((await exportTo(fixture({ records: [shared], privateRun: () => true }).session)).written, null, 'a held read that belongs to a private run');
});
