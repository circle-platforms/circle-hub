import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createDefaultRegistry, parseReference, resolveReference } from '../../../../hub/refs/api.ts';
import { getInterpreter, type CheckRequest } from '../../../../hub/rules/api.ts';
import { scopeProblem, type RunScope } from '../../../../hub/runs/engine/exact.ts';
import { MAX_CHECK_READ_BYTES } from '../../../../contracts/src/pack.ts';
import { assertEnglish } from '../testing/english.ts';
import { boundSpecifications, MAX_FRAGMENT_BYTES, specificationInput, specificationText } from './bound-specifications.ts';
import { frozenQuoteView, quoteVerdicts } from './quote-sources.ts';

// What a plan can quote of a specification is what the Hub takes: each judgment here is held against the core's own code.
const MARKDOWN = 'text/markdown; charset=utf-8';
const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
const row = (bytes: Uint8Array | string, media_type = MARKDOWN, more: Record<string, unknown> = {}) => ({ slot: 'evidence', role: 'expected', reference: `src:${sha(bytes)}`, media_type, ...more });
/** The text that the core reads in an original as a whole; null where it has none. */
async function hubText(bytes: Uint8Array, mediaType: string): Promise<string | null> {
  const read = await resolveReference(`src:${sha(bytes)}`, { reader: { user: 'usr_synthetic', role: 'user' }, consumer: 'function', parsers: createDefaultRegistry(), sources: { read: () => ({ bytes, size: bytes.length, mediaType, readTier: 'model_readable' }) } });
  assert.ok(read.resolved, JSON.stringify(read));
  return read.text;
}

test('the specifications of a run are its originals in Markdown or plain text, each once, and a plan run is bound to them by their digests', () => {
  const [one, two] = [row('one', MARKDOWN, { external: 'doc:team/one.md', artifact: 'a'.repeat(64) }), row('two', 'text/plain')];
  const run = { sources: [{ ...row('map', 'application/json'), slot: 'subject' }, one, two, { ...one, external: 'doc:team/again.md' }, row('map as evidence', 'application/json'), row('a page', 'text/html'), { ...row('noted'), slot: 'notes' }, { ...one, reference: `rec:${'b'.repeat(64)}` }, { slot: 'evidence', reference: 1 }] };
  assert.deepEqual(boundSpecifications(run).map(({ reference }) => reference), [one.reference, two.reference]);
  assert.deepEqual(specificationInput(run), { evidence: [{ reference: one.reference, artifact: 'a'.repeat(64) }, { reference: two.reference }] }, 'and by no name, which would read the file of the store anew');
  assert.deepEqual([{ sources: [run.sources[0]] }, {}, null, undefined].map(specificationInput), [{}, {}, {}, {}]);
});

test('the text of a specification is the one that the Hub reads there, and there is none where the Hub reads none', async () => {
  const utf8 = (text: string): Uint8Array => Buffer.from(text, 'utf8'), words = '# 概述\r\n上限为 16 个。\n';
  for (const [label, bytes, mediaType] of [['as it stands', utf8(words), MARKDOWN], ['no charset', utf8(words), 'text/plain'], ['a charset in quotes', utf8(words), 'text/markdown; charset="UTF-8"'], ['a byte order mark', utf8('\ufeff' + words), MARKDOWN], ['NUL', utf8(`a\0b${words}`), MARKDOWN], ['not UTF-8', Uint8Array.of(0xc9, 0xcf, 0xcf, 0xde), MARKDOWN]] as const)
    assert.equal(specificationText(bytes, mediaType), await hubText(bytes, mediaType), label);
  // The Hub reads GBK where it is declared, and nothing of a text over its limit. Neither is offered to a plan.
  assert.equal(specificationText(Uint8Array.of(0xc9, 0xcf), 'text/plain; charset=gbk'), null);
  assert.equal(MAX_FRAGMENT_BYTES, MAX_CHECK_READ_BYTES);
  assert.deepEqual([MAX_FRAGMENT_BYTES, MAX_FRAGMENT_BYTES + 1].map((size) => specificationText(new Uint8Array(size).fill(0x61), 'text/plain')?.length), [MAX_FRAGMENT_BYTES, undefined]);
});

test('a quote of a specification is judged at home as the Hub judges it: word for word in one that the run is bound to, and refused in any other original', async () => {
  const words = '# 概述\r\n上限为 16 个。\r\n下限为 1 个。\n', other = '# 别的\n上限为 32 个。\n', files = new Map([words, other].map((text) => [sha(text), Buffer.from('\ufeff' + text, 'utf8')] as const));
  const digests = [...files.values()].map(sha), [bound, unbound] = digests, bytesOf = new Map([...files.values()].map((bytes) => [sha(bytes), bytes] as const));
  const run = { run: 'run_synthetic', sources: [{ ...row('map', 'application/json'), slot: 'subject' }, { ...row(''), reference: `src:${bound}` }], items: [] }, objects = { [bound!]: specificationText(bytesOf.get(bound!)!, MARKDOWN) };
  const quotes = [[bound, '上限为 16 个。'], [bound, '16 个。\r\n下限'], [bound, words], [bound, '16 个。\n下限'], [bound, '上限为 32 个。'], [bound, ' '], [bound, '\ufeff# 概述'], [unbound, '上限为 32 个。'], [unbound, '上限为 16 个。']].map(([digest, text]) => ({ reference: `src:${digest}`, text: text! }));

  // The core: the scope of the run says whether the original is read at all, and the interpreter compares the words.
  const scope = { reader: { user: 'usr_synthetic', role: 'user', run: run.run }, sources: new Map(run.sources.map((source) => [source.reference.slice(4), 'expected'])), records: new Map() } as unknown as RunScope;
  const texts = new Map<string, string>();
  for (const { reference } of quotes) if (scopeProblem(parseReference(reference), scope) === null) texts.set(reference, (await hubText(bytesOf.get(reference.slice(4))!, MARKDOWN))!);
  const request: CheckRequest = { interpreter: 'quote@1', table: { schema: 'quote@1', origin: '合成', tier: 'blocking', basis: '合成', item: '/item', quotes: [{ select: '$.quotes[*]', text: '/text', reference: '/reference' }] }, subject: { item: 'synthetic-item', quotes }, context: {},
    sources: { text: (reference) => texts.get(reference), why: (reference) => (texts.has(reference) ? 'bound' : 'not_bound') } };
  const hub = getInterpreter('quote@1')!.run(request).map(({ verdict, code }) => [verdict, code]);
  const home = quoteVerdicts('synthetic-item', quotes.map((quote, n) => ({ quote, place: `/block_context/causal_links/${n}/quote` })), frozenQuoteView(run, undefined, objects));
  assert.deepEqual(home.outcomes.map(({ verdict, code }) => [verdict, code]), hub);
  assert.deepEqual([hub.map(([verdict]) => verdict), home.unread], [['pass', 'pass', 'pass', 'fail', 'fail', 'fail', 'fail', 'fail', 'fail'], []]);
  for (const { statement } of home.outcomes) assertEnglish(statement);

  const [, , , , , , , nowhere, elsewhere] = home.outcomes;
  assert.match(nowhere!.statement, /^the reference names an original that this run is not bound to \(at .*; got src:[0-9a-f]{64}\)\. Next: copy the sentence word for word /);
  assert.ok(elsewhere!.statement.endsWith(`Next: the sentence stands at src:${bound}; set reference to that`), elsewhere!.statement);
  // Without the sources of the run nothing says whether the original is bound, and without its text nothing is said of the quote.
  assert.deepEqual([{ run: run.run, items: [] }, run].map((one) => quoteVerdicts('synthetic-item', [{ quote: quotes[0]!, place: '/steps/0/precondition_source' }], frozenQuoteView(one)).unread.length), [1, 1]);
});
