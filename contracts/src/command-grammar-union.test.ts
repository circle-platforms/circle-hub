// Command identity of a line whose optional argument has a union type: the catalog publishes one signature per alternative under
// the same declared reference, and the line binds positionally as the declared signature does. Synthetic tree and addresses only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandIdentity, compileGrammar } from './command-grammar.ts';
import type { CatalogSignature } from './tables.ts';

const ROOT = 'c'.repeat(64);
const reference = (item: number) => `src:${ROOT}/xml@1/x/commands/scope/menu[1]/item[${item}]/arguments`;
const param = (name: string, type: 'string' | 'ipv4' | 'ipv6', optional = false) => ({
  name, type, native_type: { name: type === 'string' ? 'STRING' : 'IPADDR', declaration: 'src:synthetic', grammar: 'synthetic-tree@1' }, ...(optional ? { optional: true, default: '' } : {}),
});
/** The name, then two address positions whose IPADDR type is published as IPv4 and IPv6 alternatives. */
function expansions(item: number, required: boolean): CatalogSignature[] {
  const out: CatalogSignature[] = [];
  for (const start of ['ipv4', 'ipv6'] as const) for (const end of ['ipv4', 'ipv6'] as const) out.push({ id: `${item}.${out.length + 1}`, reference: reference(item), params: [param('name', 'string'), param('start', start, !required), param('end', end, true)] } as CatalogSignature);
  return out;
}
const grammar = (words: string[], signatures: CatalogSignature[], more: CatalogSignature[] = []) => {
  const value = compileGrammar([{ path: '/commands/' + words.join('/'), words, signatures: [...signatures, ...more] }]);
  value.tree_root = ROOT;
  return value;
};
const bound = (line: string, words: string[], signatures: CatalogSignature[], more: CatalogSignature[] = []) =>
  commandIdentity(grammar(words, signatures, more), line)?.parameters.map((value) => `${value.position}:${value.name}:${value.type.catalog_type}`) ?? null;

test('an omitted optional union argument does not move a given address to the next position', () => {
  const words = ['no', 'widget', 'pool'];
  assert.deepEqual(bound('no widget pool p1 192.0.2.70', words, expansions(1, false)), ['0:name:string', '1:start:ipv4']);
  assert.deepEqual(bound('no widget pool p1 192.0.2.70 192.0.2.71', words, expansions(1, false)), ['0:name:string', '1:start:ipv4', '2:end:ipv4']);
  assert.deepEqual(bound('no widget pool p1 2001:db8::70', words, expansions(1, false)), ['0:name:string', '1:start:ipv6']);
  assert.deepEqual(bound('no widget pool p1', words, expansions(1, false)), ['0:name:string']);
});

test('a required union position and the full lines keep the identity they had', () => {
  const words = ['widget', 'pool'];
  assert.deepEqual(bound('widget pool p1 192.0.2.70', words, expansions(1, true)), ['0:name:string', '1:start:ipv4']);
  assert.deepEqual(bound('widget pool p1 192.0.2.70 2001:db8::71', words, expansions(1, true)), ['0:name:string', '1:start:ipv4', '2:end:ipv6']);
});

test('two declared signatures that read the line alike leave one command, and any difference in what they read leaves none', () => {
  const words = ['no', 'widget', 'pool'], line = 'no widget pool p1 192.0.2.70', other = (...params: CatalogSignature['params']): CatalogSignature[] => [{ id: '2.1', reference: reference(2), params }];
  const same = commandIdentity(grammar(words, expansions(1, false), expansions(2, false)), line);
  assert.deepEqual([same?.signature, same?.parameters.map((value) => value.position)], [reference(1), [0, 1]], 'the first declared stands for it');
  // As the command tree has it: each signature names the place of the file it is declared at.
  const open = (level: string) => (signature: CatalogSignature) => ({ ...signature, access: { name: level, declaration: `${signature.reference}/level` } }) as CatalogSignature;
  assert.equal(commandIdentity(grammar(words, expansions(1, false).map(open('CONFIG')), expansions(2, false).map(open('CONFIG'))), line)?.signature, reference(1), 'open to one level, declared at two places');
  assert.equal(bound(line, words, expansions(1, false).map(open('ENABLE')), expansions(2, false).map(open('CONFIG'))), null, 'open to different levels');
  assert.equal(bound(line, words, expansions(1, false), other(param('name', 'string'), param('label', 'string'))), null, 'an address for one, a word for the other');
  assert.equal(bound(line, words, expansions(1, false), other(param('name', 'string'), param('label', 'string', true), param('start', 'ipv4'))), null, 'at another place');
});
