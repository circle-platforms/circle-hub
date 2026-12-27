// Every sentence of the Hub and of its packs that a model can be told has its English (decision 407). The Chinese sentence is the key, so
// a sentence that is changed or added in the sources is named here until hub/server/english/ or the tables/english.json of its pack has it,
// and an entry that nothing says any more is named too.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { z } from 'zod';
import { isEnglish } from '../../contracts/src/english.ts';
import { PACK_ENGLISH, PackEnglish, type Catalogue } from '../../contracts/src/sentences.ts';
import { CATALOGUE, inEnglish } from '../../hub/server/english/catalogue.ts';
import { gaps, packGaps } from '../../tools/english-catalogue.ts';

const ROOT = resolve(import.meta.dirname, '../..');
/** The packs that have a table: from then on each of their sentences needs its entry. */
const packs = packGaps().filter(({ table }) => table);
const lines = (missing: ReadonlyArray<{ text: string; at: string }>): string[] => missing.map(({ text, at }) => `${at}  ${text}`);

test('each sentence of the Hub has an entry in hub/server/english, and each entry is a sentence of the Hub', () => {
  const { missing, unused } = gaps();
  assert.deepEqual(lines(missing), [], 'these sentences have no English: add them to the file of their package in hub/server/english/');
  assert.deepEqual(unused, [], 'nothing says these sentences any more: take them out of hub/server/english/');
});

test('each sentence of a pack has an entry in its tables/english.json, and each entry is a sentence of the pack', () => {
  for (const { pack, missing, unused } of packs) {
    assert.deepEqual(lines(missing), [], `these sentences have no English: add them to packs/${pack}/${PACK_ENGLISH}`);
    assert.deepEqual(unused, [], `nothing says these sentences any more: take them out of packs/${pack}/${PACK_ENGLISH}`);
  }
});

test('the English of an entry is English and has every insertion of the Chinese once', () => {
  const holes = (text: string): string => (text.match(/\{\d+\}/g) ?? []).sort().join();
  // Insertions side by side are filled in as one (contracts/src/sentences.ts): where the English has them apart, a model reads “{0}”.
  const apart = (chinese: string, english: string): boolean => (chinese.match(/(?:\{\d+\})+/g) ?? []).some((insertion) => !english.includes(insertion));
  const tables: Array<readonly [string, Catalogue]> = [['the Hub', CATALOGUE], ...packs.map(({ pack }) => [pack, PackEnglish.parse(JSON.parse(readFileSync(join(ROOT, 'packs', pack, PACK_ENGLISH), 'utf8'))).sentences] as const)];
  for (const [owner, table] of tables) assert.deepEqual(Object.entries(table).filter(([chinese, english]) => holes(chinese) !== holes(english) || apart(chinese, english) || !isEnglish(english)), [], owner);
});

test('what zod says in Chinese of a table that does not have its shape has its English', () => {
  const cases: Array<readonly [z.ZodType, unknown]> = [
    [z.string(), 5], [z.literal('a@1'), 'b'], [z.enum(['a', 'b']), 'c'], [z.string().max(3), 'abcd'], [z.string().min(3), 'a'], [z.number().max(3), 4], [z.number().min(3), 1], [z.array(z.string()).max(1), ['a', 'b']], [z.array(z.string()).min(1), []],
    [z.string().startsWith('x'), 'a'], [z.string().endsWith('x'), 'a'], [z.string().includes('x'), 'a'], [z.string().regex(/^x$/), 'a'], [z.number().multipleOf(5), 3], [z.strictObject({ a: z.string() }), { a: 'x', b: 1 }], [z.union([z.string(), z.number()]), true],
    [z.record(z.string().regex(/^k/), z.string()), { a: 'x' }], [z.iso.datetime(), 'x'], [z.iso.date(), 'x'], [z.url(), 'x'], [z.uuid(), 'x'], [z.base64(), '*'], [z.ipv4(), 'x'], [z.object({ a: z.string() }), null], [z.array(z.string()), 'x'], [z.number(), Number.NaN], [z.int(), 1.5],
  ];
  for (const [schema, value] of cases) {
    const said = schema.safeParse(value, { error: z.locales.zhCN().localeError }).error!.issues.map(({ message }) => message);
    assert.deepEqual(said.filter((message) => !isEnglish(inEnglish(message, true) ?? message)), []);
  }
});
