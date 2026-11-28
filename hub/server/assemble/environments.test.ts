// What the Hub writes for a member's environment (environments.ts): the inventory document its bookings read, published as the Hub's own act
// with the member named, the same again as no change, a changed inventory of the same environment as a new revision, and a document of
// another name or of somebody else's under the same name left alone. Temporary PostgreSQL, synthetic content only.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { docPointerName } from '../../refs/api.ts';
import { canonicalBytes, sha256Hex, type Principal } from '../../records/api.ts';
import { startPostgres, type TemporaryPostgres } from '../../testing/postgres.ts';
import { openTestRecords } from '../../testing/records.ts';
import { createDocs } from '../docs.ts';
import { createHostedEnvironments, inventoryDocumentName } from './environments.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

const manifestOf = (environment: string, devices: string[]) => ({
  schema: 'test-bed-manifest@1',
  beds: [{ name: environment, devices: devices.map((name, index) => ({ name, type: 'client', ipv4: [`192.0.2.${10 + index}/26`], ipv6: [] })), services: [], reserved: [] }],
});

async function world(t: { after(fn: () => unknown): void }) {
  const kit = await openTestRecords({ postgres });
  t.after(() => kit.close());
  const admin = (await kit.principals.bootstrapAdmin('管理员')).user;
  const member = await kit.principals.createUser(admin, '合成成员', 'user');
  const principal = (u: { id: string; name: string; role: Principal['role'] }): Principal => ({ id: u.id, name: u.name, role: u.role });
  const docs = createDocs({ records: kit, workflows: { byDigest: async () => null, forUser: async () => null, summaries: async () => [] } as never });
  return { kit, docs, environments: createHostedEnvironments({ records: kit, docs }), admin: principal(admin), member: principal(member) };
}

test('the inventory document is published as an administrator\'s act that names the member, and published again it changes nothing', async (t) => {
  const w = await world(t);
  const manifest = manifestOf('bed-x', ['client0']);
  const first = await w.environments.publishInventory({ owner: { id: w.member.id, name: w.member.name }, environment: 'bed-x', manifest });
  assert.ok(first.ok);
  assert.equal(first.document, 'member-bed-bed-x');
  assert.equal(first.document, inventoryDocumentName('bed-x'));
  assert.equal(first.sha256, sha256Hex(canonicalBytes(manifest)));
  assert.deepEqual(await w.docs.show(first.document), { name: first.document, sha256: first.sha256, size: canonicalBytes(manifest).byteLength });
  const history = await w.kit.pointers.history(docPointerName(first.document));
  assert.equal(history.items.length, 1);
  const detail = history.items[0]!.body.detail as { by: string | null; note: string | null };
  assert.equal(detail.by, w.admin.id, 'the record is the Hub\'s own act: an enabled administrator, not the member');
  assert.match(String(detail.note), /合成成员/);
  assert.match(String(detail.note), /bed-x/);
  const again = await w.environments.publishInventory({ owner: { id: w.member.id, name: w.member.name }, environment: 'bed-x', manifest });
  assert.deepEqual(again, first);
  assert.equal((await w.kit.pointers.history(docPointerName(first.document))).items.length, 1, 'no new revision');
});

test('a changed inventory of the same environment is a new revision of the same document', async (t) => {
  const w = await world(t);
  const first = await w.environments.publishInventory({ owner: { id: w.member.id, name: w.member.name }, environment: 'bed-x', manifest: manifestOf('bed-x', ['client0']) });
  const second = await w.environments.publishInventory({ owner: { id: w.member.id, name: w.member.name }, environment: 'bed-x', manifest: manifestOf('bed-x', ['client0', 'client1']) });
  assert.ok(first.ok && second.ok);
  assert.equal(second.document, first.document);
  assert.notEqual(second.sha256, first.sha256);
  assert.equal((await w.docs.show(first.document))?.sha256, second.sha256);
});

test('a document the Hub did not make for this environment is not overwritten, and the member is told why', async (t) => {
  const w = await world(t);
  const foreign = canonicalBytes({ schema: 'test-bed-manifest@1', beds: [{ name: 'bed-other', devices: [], services: [], reserved: [] }] });
  await w.docs.put(w.admin, 'member-bed-bed-x', foreign, { fileName: 'member-bed-bed-x.json' });
  const refused = await w.environments.publishInventory({ owner: { id: w.member.id, name: w.member.name }, environment: 'bed-x', manifest: manifestOf('bed-x', ['client0']) });
  assert.ok(!refused.ok);
  assert.match(refused.message, /member-bed-bed-x.*占用/);
  assert.equal((await w.docs.show('member-bed-bed-x'))?.sha256, sha256Hex(foreign), 'the head is what it was');
});

test('a name that cannot be a document name, and a Hub with no enabled administrator, are answered in words and write nothing', async (t) => {
  const w = await world(t);
  const tooLong = await w.environments.publishInventory({ owner: { id: w.member.id, name: w.member.name }, environment: 'b'.repeat(54), manifest: manifestOf('x', ['client0']) });
  assert.ok(!tooLong.ok);
  assert.match(tooLong.message, /文档名/);
  const none = createHostedEnvironments({ records: { principals: { list: async () => [w.member] }, objects: w.kit.objects } as never, docs: w.docs });
  const noAdmin = await none.publishInventory({ owner: { id: w.member.id, name: w.member.name }, environment: 'bed-x', manifest: manifestOf('bed-x', ['client0']) });
  assert.ok(!noAdmin.ok);
  assert.match(noAdmin.message, /管理员/);
  assert.equal(await w.docs.show('member-bed-bed-x'), null);
});
