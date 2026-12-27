// An administrator is told what he can do himself: a registered command or a page of the console, never to ask an administrator.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PROTOCOL_CODES } from '../../contracts/generated/protocol.ts';
import { COMMAND_METADATA } from './command-registry.ts';
import { adminFix, commandOf } from './admin-fixes.ts';

const CODES = [
  'SOURCE_UNAVAILABLE', 'IDENTITY_UNMAPPED', 'LEASE_UNAVAILABLE', 'SOURCE_RETRYABLE', 'SOURCE_INTEGRITY_UNPROVEN', 'SOURCE_READ_FAILED', 'SOURCE_READ_LIMIT',
  'SOURCE_REDIRECT_REFUSED', 'AUDIENCE_VISIBILITY_EXCEEDED', 'SPACE_CAPACITY_EXCEEDED', 'SPACE_INDEX_LIMIT', 'PACK_PERSONAL_CAPABILITY_DENIED', 'MEMORY_DOCUMENT_LIMIT',
  'MEMORY_SPACE_LIMIT', 'MEMORY_TEAM_DISABLED',
] as const;

const commands = (text: string): string[] => [...text.matchAll(/\bcircle-hub\s+([a-z][a-z0-9-]*)/g)].map((match) => match[1]!);

test('every code whose next step asks an administrator has one of its own for him, with registered commands only', () => {
  for (const code of CODES) {
    assert.match(PROTOCOL_CODES[code].english.fix, /administrator/, code);
    const fix = adminFix({ code });
    assert.ok(fix !== undefined, code);
    assert.doesNotMatch(fix, /administrator/, code);
    assert.ok(/\/console\//.test(fix) || commands(fix).length > 0, `${code} names a command or a page`);
    for (const name of commands(fix)) assert.ok(COMMAND_METADATA.some((command) => command.name === name), `circle-hub ${name}`);
  }
  assert.equal(commandOf('pack.assign'), 'circle-hub pack assign');
});

test('what an object is that may not be read is decided by the place in the call, never by the words of the refusal', () => {
  const poison = '知识树根 分享读取权限 resource assign';
  assert.match(adminFix({ code: 'SOURCE_NOT_PERMITTED', fix: poison, path: '/pack' })!, /pack assign/);
  assert.match(adminFix({ code: 'SOURCE_NOT_PERMITTED', fix: poison, path: '/resource' })!, /resource assign/);
  assert.match(adminFix({ code: 'SOURCE_NOT_PERMITTED', fix: poison, path: '/root' })!, /product line/);
  assert.equal(adminFix({ code: 'SOURCE_NOT_PERMITTED', fix: poison, path: '/reference' }), undefined);
  assert.equal(adminFix({ code: 'SOURCE_NOT_PERMITTED', fix: poison }), undefined);
  assert.equal(adminFix({ code: 'synthetic.unknown', fix: poison }), undefined);
});

test('a refusal that names the system whose credential failed keeps its own next step for an administrator too', () => {
  const own = 'An administrator renews the account of “合成 PLM”. Then start again';
  assert.equal(adminFix({ code: 'SOURCE_UNAVAILABLE', fix: own }), undefined);
  assert.match(adminFix({ code: 'SOURCE_UNAVAILABLE', fix: PROTOCOL_CODES.SOURCE_UNAVAILABLE.english.fix })!, /circle-hub logs/);
});
