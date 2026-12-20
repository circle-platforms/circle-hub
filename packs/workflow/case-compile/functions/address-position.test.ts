import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confirmedAddresses } from './address-position.ts';
import { planDisclosuresOf } from './delivery.ts';
import { parseInterface } from './manifest.ts';

const FROM = '192.0.2.200';
const TO = '192.0.2.90';
const V6_FROM = '2001:db8::1';
const V6_TO = '2001:db8::90';

function disclosureOf(command: string, from: string, to: string, assertion: string) {
  const submission = {
    items: [{
      item: 'syn',
      slots: {
        plan: [{
          data: {
            steps: [{ args: [command], keywords: {} }],
            expects: [{ text: assertion }],
            replacements: [{ case: from, bed: to }],
            recomposition: { rebindings: [] },
          },
        }],
      },
    }],
  };
  const disclosure = planDisclosuresOf(submission, 'syn');
  const plan = submission.items[0]!.slots.plan[0]!.data;
  return { disclosure, command: plan.steps[0]!.args[0], assertion: plan.expects[0]!.text };
}

test('a whole CIDR token confirms its address, including a quoted token, and the prefix stays', () => {
  for (const command of [`show demo peer "${TO}/32"`, `show demo peer '${TO}/32'`, `show demo peer ${TO}/32`]) {
    assert.deepEqual(confirmedAddresses(command), [TO], command);
    const row = disclosureOf(command, FROM, TO, 'server ready');
    assert.equal(row.command, command);
    assert.equal(row.assertion, 'server ready');
    assert.deepEqual(row.disclosure.replacements, [{ case: FROM, bed: TO }]);
    assert.deepEqual(row.disclosure.claims, []);
  }
  for (const prefix of [128, 32]) {
    const token = `${V6_TO}/${prefix}`;
    assert.equal(parseInterface('ipv6', token)?.address, V6_TO);
    const command = `show demo peer "${token}"`;
    assert.deepEqual(confirmedAddresses(command), [V6_TO], command);
    const row = disclosureOf(command, V6_FROM, V6_TO, 'server ready');
    assert.equal(row.command, command);
    assert.deepEqual(row.disclosure.replacements, [{ case: V6_FROM, bed: V6_TO }]);
  }
  const still = `show demo peer "${FROM}/32"`;
  assert.deepEqual(confirmedAddresses(still), [FROM]);
  assert.deepEqual(disclosureOf(still, FROM, TO, 'server ready').disclosure.replacements, []);
  assert.deepEqual(disclosureOf(still, FROM, TO, 'server ready').disclosure.claims, [{ case: FROM, bed: TO }]);
});

test('a CIDR confirms exactly when parseInterface accepts the whole token', () => {
  for (const token of [`${TO}/32`, `${V6_TO}/128`, `${V6_TO}/32`, `${TO}/33`, `${TO}/128`, `${V6_TO}/129`, `${TO}/`, `${TO}/32/1`, `sample only ${TO}/32`]) {
    const parsed = parseInterface('ipv4', token)?.address ?? parseInterface('ipv6', token)?.address ?? null;
    assert.deepEqual(confirmedAddresses(`show demo peer "${token}"`), parsed === null ? [] : [parsed], token);
  }
});

test('prose, a query value, a bad prefix and an assertion do not confirm the address', () => {
  const query = `show demo peer "http://192.0.2.1/a.txt?value=${TO}/32"`;
  assert.deepEqual(confirmedAddresses(query), ['192.0.2.1']);
  const assertion = `saw "${TO}/32"`;
  for (const command of [query, `show demo peer "sample only ${TO}/32"`, `show demo peer "${TO}/33"`, `show demo peer "${V6_TO}/129"`, 'show demo peer ready']) {
    const row = disclosureOf(command, FROM, TO, assertion);
    assert.equal(row.command, command);
    assert.equal(row.assertion, assertion);
    assert.deepEqual(row.disclosure.replacements, [], command);
    assert.deepEqual(row.disclosure.claims, [{ case: FROM, bed: TO }]);
  }
});
