// Scenario 75 (the record of 2026-12-20): the inventory document of an environment got a new revision and the executor that declares it
// followed, while a member still held a booking made on the old revision. The inventory of a booking is frozen in the run that took
// it, so the booking stayed on the old one. What the member's client asks the Hub for to open work on that booking (list_task_packs
// with `booking`: a compile opens with it, the install workflow reads its inventory from it) used to answer one row with no inventory;
// the client went on from the booking's own old inventory and the work was refused only at dispatch, after all of it was done. The
// shape is the recorded one: an administrator puts the inventory and registers an executor on its digest, a member books the
// environment, the administrator puts the next revision and moves the executor to it. Checked through the doors a member's client has
// (the MCP tools) and the services behind the administrator's commands (doc put, executor update):
//   - while the booking and the executor agree, the booking's documents are listed with the booking's own inventory (the control);
//   - after the document and the executor moved, the same call is refused at once with the registered code at the booking, and lists
//     nothing; the refusal names the document and the two revisions;
//   - released and booked again, the same call lists the new revision;
//   - the other way round (the document moved, the executor not yet): a booking made on the new revision is refused too, with the
//     step that is the administrator's, and the same booking is listed once the administrator has moved the executor;
//   - a booking made from another document than the executor declares is not called behind: it is listed as it was, with no inventory.
// Synthetic names and addresses (192.0.2.0/24) only; no device is reached.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { addSyntheticExecutor } from '../../hub/dispatch/testing/credentials.ts';
import { definition as executorDefinition } from '../../hub/dispatch/testing/definition.ts';
import { UPDATE_MANIFEST } from '../../hub/dispatch/refusal-text.ts';
import { createTestHub, type TestHub, type TestUser } from '../../hub/server/testing-real.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { connect, type McpClient } from './support/mcp.ts';

/** The workflow whose executors the booking is asked about: the one that reads its inventory from the booking's documents. */
const WORKFLOW = 'bed-install';
const NEED = { devices: [{ type: 'load-balancer', count: 1 }, { type: 'client', count: 1 }] };
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));

/** The nth revision of an inventory: the load balancer shows one more address with each. */
const inventory = (bed: string, revision: number) => ({
  schema: 'test-bed-manifest@1',
  beds: [{
    name: bed,
    devices: [
      { name: 'lb0', type: 'load-balancer', ipv4: Array.from({ length: revision }, (_, at) => `192.0.2.${10 + at}/26`), ipv6: [] },
      { name: 'client0', type: 'client', ipv4: ['192.0.2.80/26'], ipv6: [] },
    ],
    services: [],
    reserved: [],
  }],
});

/** One environment of the Hub: its inventory document, the revisions put so far and the executor that declares one of them. */
interface Environment {
  bed: string;
  document: string;
  executor: string;
  /** The digests of the document's revisions, oldest first. */
  revisions: string[];
}

describe('scenario 75: a booking whose inventory the document and the executor have moved past', () => {
  let postgres: TemporaryPostgres;
  let hub: TestHub;
  let member: TestUser;
  let client: McpClient;

  const admin = () => hub.admin.principal;
  const registry = () => hub.hub.dispatch!.registry;
  const reference = (environment: Environment, revision: number) => `doc:doc:${environment.document}@${environment.revisions[revision]}`;

  /** What the administrator does to an environment: puts its inventory as a named document and registers the executor on that revision. */
  async function declare(tag: string, document = `story-topology-${tag}`): Promise<Environment> {
    const bed = 'story-bed-' + tag;
    await hub.hub.docs.put(admin(), document, bytes(inventory(bed, 1)), { fileName: document + '.json' });
    const digest = (await hub.hub.docs.show(document))!.sha256;
    const raw = executorDefinition('http://127.0.0.1:1/mcp');
    const registered = await addSyntheticExecutor(hub.records, registry(), admin(), {
      ...raw, target: bed, manifest_sha256: digest, resources: ['bed/' + bed + '/lb0', 'bed/' + bed + '/client0'], proof: { ...raw.proof, package: WORKFLOW },
    }, 'synthetic-booking-key');
    await hub.records.authorizations.assignResource(admin(), registered.id, member.user.id);
    return { bed, document, executor: registered.id, revisions: [digest] };
  }
  /** The administrator puts the next revision of the document. */
  async function move(environment: Environment): Promise<void> {
    await hub.hub.docs.put(admin(), environment.document, bytes(inventory(environment.bed, environment.revisions.length + 1)), { fileName: environment.document + '.json' });
    environment.revisions.push((await hub.hub.docs.show(environment.document))!.sha256);
  }
  /** The administrator registers the executor on the newest revision of the document. */
  async function follow(environment: Environment): Promise<void> {
    const digest = environment.revisions.at(-1)!;
    await registry().amend(admin(), environment.executor, (source) => ({ ...source, manifest_sha256: digest }));
  }
  /** The member books the whole environment from a named document (the head of it when he does). */
  async function book(environment: Environment, document = environment.document): Promise<string> {
    const answer = await client.call('start_run', { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:' + document } }, parameters: { action: 'acquire', bed: environment.bed, need: NEED } });
    assert.equal(answer.isError, false, JSON.stringify(answer.out.errors));
    return answer.out.run!.run;
  }
  async function release(environment: Environment, booking: string): Promise<void> {
    const answer = await client.call('start_run', { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:' + environment.document } }, predecessor: booking, parameters: { action: 'release', booking } });
    assert.equal(answer.isError, false, JSON.stringify(answer.out.errors));
  }
  /** What the member's client asks for to open work on his booking. */
  const documentsOf = (booking: string) => client.call('list_task_packs', { booking: { run: booking, workflow: WORKFLOW } });
  /** The answer that names the booking's documents: ok, and one row, with the inventory the booking froze. */
  function listed(answer: Awaited<ReturnType<typeof documentsOf>>, manifest: string | null): void {
    assert.equal(answer.isError, false, JSON.stringify(answer.out.errors));
    assert.deepEqual(answer.out.booking_documents, [{ inputs: {}, manifest }]);
  }
  /** The refusal of a booking that is not on the revision the executor declares: the registered code at the booking, and nothing listed. */
  function refused(answer: Awaited<ReturnType<typeof documentsOf>>, environment: Environment, revisions: [number, number]) {
    assert.equal(answer.isError, true);
    assert.equal(answer.out.errors.length, 1);
    const [error] = answer.out.errors;
    assert.equal(error!.code, 'SOURCE_READ_FAILED');
    assert.equal(error!.path, '/booking/run');
    assert.equal(answer.out.booking_documents, undefined);
    // The member is told which document and which two revisions: values to look up, not words.
    for (const value of [environment.document, ...revisions.map((at) => environment.revisions[at]!.slice(0, 12))]) assert.ok(error!.message.includes(value), value);
    assert.ok((error!.fix ?? '') !== '', 'the refusal says what to do');
    return error!;
  }

  before(async () => {
    postgres = await startPostgres();
    hub = await createTestHub({ postgres, repositoryPacks: ['test-bed', WORKFLOW], stubs: false, requireOsIsolation: false });
    member = await hub.createUser('合成预订用户');
    for (const pack of ['test-bed', WORKFLOW]) await hub.assignPack(member.principal, pack);
    client = await connect(hub, member.token);
  }, { timeout: 120_000 });

  after(async () => {
    await client?.close().catch(() => undefined);
    await hub?.close().catch(() => undefined);
    await postgres?.stop().catch(() => undefined);
  });

  test('the document and the executor moved after the member booked: his booking is refused at once, and booked again it is listed with the new revision', { timeout: 120_000 }, async () => {
    const environment = await declare('moved');
    const booked = await book(environment);
    // The control: the booking and the executor agree on the first revision.
    listed(await documentsOf(booked), reference(environment, 0));

    await move(environment);
    await follow(environment);
    const stale = refused(await documentsOf(booked), environment, [0, 1]);
    assert.notEqual(stale.fix, UPDATE_MANIFEST, 'the booking is the member\'s to take again: the administrator has nothing to do');

    // The way out the refusal gives: release the booking and book again.
    await release(environment, booked);
    const again = await book(environment);
    assert.notEqual(again, booked);
    listed(await documentsOf(again), reference(environment, 1));
  });

  test('the document moved and the executor did not follow: a booking made on the new revision is refused with the administrator\'s step, and listed once he moved the executor', { timeout: 120_000 }, async () => {
    const environment = await declare('ahead');
    await move(environment);
    const booked = await book(environment);
    const waiting = refused(await documentsOf(booked), environment, [1, 0]);
    assert.equal(waiting.fix, UPDATE_MANIFEST);

    // The same booking needs nothing but the administrator's step.
    await follow(environment);
    listed(await documentsOf(booked), reference(environment, 1));
  });

  test('a booking made from another document than the executor declares is not called behind: it is listed as it was, with no inventory', { timeout: 120_000 }, async () => {
    const environment = await declare('other');
    // The same environment described by a second document: the executor declares the first one.
    const other: Environment = { ...environment, document: 'story-topology-other-copy', revisions: [] };
    await hub.hub.docs.put(admin(), other.document, bytes(inventory(other.bed, 5)), { fileName: other.document + '.json' });
    other.revisions.push((await hub.hub.docs.show(other.document))!.sha256);
    const booked = await book(environment, other.document);
    listed(await documentsOf(booked), null);
    // The first document moving does not change that: the booking was never made from it.
    await move(environment);
    await follow(environment);
    listed(await documentsOf(booked), null);
  });
});
