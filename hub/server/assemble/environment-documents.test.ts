// The documents of a member's environment are read by those who may use it (environment-documents.ts). Everything is synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorBinding } from '../../dispatch/api.ts';
import type { Principal } from '../../records/api.ts';
import { createEnvironmentDocumentRule, type EnvironmentDocumentSources } from './environment-documents.ts';

const OWNER: Principal = { id: 'usr_01hsynthet1c0wner00000000a', name: '合成成员甲', role: 'user' };
const COLLEAGUE: Principal = { id: 'usr_01hsynthet1cc011eague0000b', name: '合成成员乙', role: 'user' };
const STRANGER: Principal = { id: 'usr_01hsynthet1cstranger0000c', name: '合成成员丙', role: 'user' };

const INVENTORY_SHA = 'a'.repeat(64);
const OTHER_SHA = 'b'.repeat(64);
const inventoryOf = (environment: string): Uint8Array => new TextEncoder().encode(JSON.stringify({ beds: [{ name: environment, devices: [] }] }));

const binding = (over: Partial<ExecutorBinding>): ExecutorBinding => ({ id: 'exe_01hsynthet1cexecutor0000a', target: 'env-one', enabled: true, resources: ['bed/env-one/lb0'], documents: [], manifest: null, program: null, ...over });

const NAMES: Record<string, string> = { [OWNER.id]: OWNER.name, [COLLEAGUE.id]: COLLEAGUE.name, [STRANGER.id]: STRANGER.name };

function rule(over: Partial<EnvironmentDocumentSources> & { bindings?: ExecutorBinding[]; documents?: Record<string, string>; given?: Record<string, string[]>; held?: Record<string, string[]> } = {}) {
  const asked: string[] = [];
  const documents = over.documents ?? {};
  const given = over.given ?? {};
  const sources: EnvironmentDocumentSources = {
    executors: { bindings: async () => over.bindings ?? [] },
    current: async (name) => (documents[name] === undefined ? null : { sha256: documents[name]! }),
    bytes: over.bytes ?? (async () => null),
    registrations: over.registrations ?? (async () => []),
    mayUse: async (reader, executor) => {
      asked.push(reader.id + ' ' + executor);
      return (given[executor] ?? []).includes(reader.id);
    },
    nameOf: async (account) => NAMES[account] ?? null,
    holding: async (prefix) => over.held?.[prefix] ?? [],
  };
  return { check: createEnvironmentDocumentRule(sources), asked };
}

test('a document an executor made from a program names is read by those who may use that executor, and by nobody else', async () => {
  const made = binding({ program: 'exe_01hsynthet1cpr0gram000000a', documents: ['member-contract-env-one', 'member-profile-env-one'], manifest: INVENTORY_SHA });
  const { check } = rule({
    bindings: [made],
    documents: { 'member-contract-env-one': OTHER_SHA, 'member-bed-env-one': INVENTORY_SHA },
    given: { [made.id]: [OWNER.id, COLLEAGUE.id] },
    registrations: async () => [{ prefix: 'bed/env-one/', owner: OWNER.id }, { prefix: 'bed/env-two/', owner: STRANGER.id }],
    held: { 'bed/env-one/': [COLLEAGUE.id, COLLEAGUE.id] },
  });
  for (const name of ['member-contract-env-one', 'member-profile-env-one', 'member-bed-env-one']) {
    assert.equal(await check(name, OWNER), null, name);
    assert.equal(await check(name, COLLEAGUE), null, name + ' for the one it was shared with');
    const refused = await check(name, STRANGER);
    // He is told whose it is and who holds it now, so that he knows whom to turn to; once each.
    assert.equal(refused, '这份文档是测试环境 env-one 的，只有能用这套环境的账户可以读。这套环境由 合成成员甲 登记，现在被 合成成员乙 占用', name);
  }
});

test('the refusal says that nobody holds the environment when nobody does, and names no owner it cannot find', async () => {
  const made = binding({ program: 'exe_01hsynthet1cpr0gram000000a', documents: ['member-contract-env-one'] });
  const free = rule({ bindings: [made], documents: { 'member-contract-env-one': OTHER_SHA }, registrations: async () => [{ prefix: 'bed/env-one/', owner: OWNER.id }] });
  assert.equal(await free.check('member-contract-env-one', STRANGER), '这份文档是测试环境 env-one 的，只有能用这套环境的账户可以读。这套环境由 合成成员甲 登记，现在没有人占着');
  // An owner whose account is gone is not named; a registration that cannot be found leaves the sentence as it is.
  const gone = rule({ bindings: [made], documents: { 'member-contract-env-one': OTHER_SHA }, registrations: async () => [{ prefix: 'bed/env-one/', owner: 'usr_01hsynthet1cg0ne0000000000' }] });
  assert.equal(await gone.check('member-contract-env-one', STRANGER), '这份文档是测试环境 env-one 的，只有能用这套环境的账户可以读。现在没有人占着');
  const unregistered = rule({ bindings: [made], documents: { 'member-contract-env-one': OTHER_SHA } });
  assert.equal(await unregistered.check('member-contract-env-one', STRANGER), '这份文档是测试环境 env-one 的，只有能用这套环境的账户可以读');
});

test('the inventory is known by its content: the document whose digest the executor names, whatever it is called', async () => {
  const made = binding({ program: 'exe_01hsynthet1cpr0gram000000a', manifest: INVENTORY_SHA });
  const { check } = rule({ bindings: [made], documents: { 'any-name': INVENTORY_SHA, 'member-bed-env-one': OTHER_SHA }, given: { [made.id]: [OWNER.id] } });
  assert.match(String(await check('any-name', STRANGER)), /env-one/);
  assert.equal(await check('any-name', OWNER), null);
  // A document of that name with other content is not this executor's inventory, and nothing else here makes it an environment's.
  assert.equal(await check('member-bed-env-one', STRANGER), null);
});

test('a document of an executor an administrator wrote is as it was: everybody who has a run for it reads it', async () => {
  const written = binding({ program: null, documents: ['runner-contract'], manifest: INVENTORY_SHA });
  const { check, asked } = rule({ bindings: [written], documents: { 'runner-contract': OTHER_SHA, 'bed-topology': INVENTORY_SHA } });
  assert.equal(await check('runner-contract', STRANGER), null);
  assert.equal(await check('bed-topology', STRANGER), null);
  assert.deepEqual(asked, [], 'nobody is asked whether he may use it');
});

test('the inventory of a registered environment that no executor covers is read by the owner of the registration alone', async () => {
  const sources = {
    documents: { 'member-bed-env-two': INVENTORY_SHA },
    bytes: async (sha256: string) => (sha256 === INVENTORY_SHA ? inventoryOf('env-two') : null),
    registrations: async () => [{ prefix: 'bed/env-two/', owner: OWNER.id }, { prefix: 'bed/env-three/', owner: COLLEAGUE.id }],
  };
  const { check } = rule(sources);
  assert.equal(await check('member-bed-env-two', OWNER), null);
  assert.equal(await check('member-bed-env-two', COLLEAGUE), '这份文档是测试环境 env-two 的清单，只有能用这套环境的账户可以读。这套环境由 合成成员甲 登记，现在没有人占着');
  assert.match(String(await check('member-bed-env-two', STRANGER)), /env-two/);
});

test('a name alone makes no document an environment\'s: one that is called like an inventory and is something else stays readable', async () => {
  const { check } = rule({
    documents: { 'member-bed-env-two': OTHER_SHA },
    bytes: async () => new TextEncoder().encode(JSON.stringify({ beds: [{ name: 'another', devices: [] }, { name: 'env-two', devices: [] }] })),
    registrations: async () => [{ prefix: 'bed/env-two/', owner: OWNER.id }],
  });
  assert.equal(await check('member-bed-env-two', STRANGER), null);
  // and a document nobody published is not restricted here: the reader says it is absent
  assert.equal(await check('member-bed-env-nine', STRANGER), null);
});

test('an environment covered by two executors made from programs is read by whoever may use either', async () => {
  const first = binding({ id: 'exe_01hsynthet1cexecutor0000a', program: 'exe_01hsynthet1cpr0gram000000a', documents: ['member-contract-env-one'] });
  const second = binding({ id: 'exe_01hsynthet1cexecutor0000b', program: 'exe_01hsynthet1cpr0gram000000b', documents: ['member-contract-env-one'] });
  const { check } = rule({ bindings: [first, second], documents: { 'member-contract-env-one': OTHER_SHA }, given: { [second.id]: [COLLEAGUE.id] } });
  assert.equal(await check('member-contract-env-one', COLLEAGUE), null);
  assert.match(String(await check('member-contract-env-one', STRANGER)), /env-one/);
});

test('the inventory of an environment nobody has registered any more and no executor covers is read by nobody here (decision 222): a name that is called like one and holds something else stays readable', async () => {
  const sources = {
    documents: { 'member-bed-env-gone': INVENTORY_SHA, 'member-bed-env-else': OTHER_SHA },
    bytes: async (sha256: string) => (sha256 === INVENTORY_SHA ? inventoryOf('env-gone') : inventoryOf('another')),
    registrations: async () => [{ prefix: 'bed/env-three/', owner: COLLEAGUE.id }],
  };
  const { check } = rule(sources);
  for (const reader of [OWNER, COLLEAGUE, STRANGER]) {
    assert.equal(await check('member-bed-env-gone', reader), '这份文档是测试环境 env-gone 的清单，这套环境现在没有登记在任何人名下，只有管理员可以读');
  }
  assert.equal(await check('member-bed-env-else', STRANGER), null);
});
