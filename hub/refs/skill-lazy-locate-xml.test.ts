import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { parseDocument } from './api.ts';
import { xmlParser } from '../../packs/skill/xml-format/api.ts';
import { PARSE_SANDBOX_LIMITS } from './skills.ts';
import type { ParsedDocument } from './parser.ts';
import { commandTree, compareDocument, measure, openLazy, sameFragment, selectorSegment } from './skill-lazy-support.ts';

// What this test proves is counted, not timed: the size of the parse output, that it carries no fragments, how many sandbox
// launches locating every selector takes, and that each located fragment equals the eager parse. The skill parser's time limits
// are backstops against a function that does not finish (skills.ts); a loaded runner must not decide the outcome, and two of
// them used to: the limit of one sandbox call (30 s) and the deadline of one `prefetch` (120 s, over every call it makes).
// So the call limit is raised to the sandbox's own maximum for this process only (each test file has its own process), and the
// selectors are located in bounded batches, each its own `prefetch` with its own deadline, whose launches are counted. A hang
// is caught by the test's own timeout below.
Object.assign(PARSE_SANDBOX_LIMITS, { timeoutMs: 120_000 });
/** The size of one locate batch of skills.ts (LOCATE_BATCH): a bounded `prefetch` of this many selectors is one sandbox launch. */
const LOCATE_BATCH = 256;

const lazy = await openLazy(['xml']);
after(() => lazy.close());

/** The document whose `prefetch` locates in bounded batches and counts one sandbox launch for each; everything else is the document's own. */
function inBoundedBatches(document: ParsedDocument): ParsedDocument {
  const firstAttempts = () => lazy.attempts.filter(attempt => attempt.attempt === 1).length;
  return {
    ...document,
    prefetch: async (selectors: string[]) => {
      for (let at = 0; at < selectors.length; at += LOCATE_BATCH) {
        const launched = firstAttempts();
        await document.prefetch!(selectors.slice(at, at + LOCATE_BATCH));
        assert.equal(firstAttempts() - launched, 1, `one sandbox launch for the bounded batch of selectors from ${at}`);
      }
    },
  };
}

test('a large synthetic xml document stays inside the sandbox output budget and locates on demand', { timeout: 600_000 }, async () => {
  const xml = commandTree();
  const xmlEager = xmlParser.parse(xml);
  assert.ok(xml.length >= 2 * 1024 * 1024);
  assert.ok(xmlEager.summary().elements as number >= 20000);
  assert.ok(xmlEager.summary().depth as number >= 8);
  await measure('xml-format', xml);

  const parsers = lazy.parsers();
  await parsers.refresh!();
  const installed = parsers.get('xml@1');
  assert.ok(installed);
  const tinyXml = Buffer.from('<?xml version="1.0"?><root a="1" b="2"><child a="3" b="4">合成</child></root>');
  const tinyXmlDoc = await parseDocument(installed, tinyXml);
  assert.equal(tinyXmlDoc.prefetch, undefined);
  const tinyXmlEager = xmlParser.parse(tinyXml);
  for (const selector of tinyXmlEager.listSelectors('', { properties: true })) await sameFragment(tinyXmlDoc.locate(selector), tinyXmlEager.locate(selector), selector);

  const xmlDoc = await parseDocument(installed, xml);
  const firstXml = xmlEager.locate(xmlEager.listSelectors('')[0]);
  const index = (firstXml?.data as { index?: string } | undefined)?.index;
  assert.equal(typeof index, 'string');
  const attribute = `${index}/${selectorSegment('@a')}`;
  assert.ok(xmlEager.locate(attribute), attribute);
  const launchesBefore = lazy.attempts.filter(attempt => attempt.attempt === 1).length;
  await compareDocument(inBoundedBatches(xmlDoc), xmlEager, 'xml', lazy.attempts, [index as string, attribute]);
  // The sample of fragments, then every selector in bounded batches: the launches are the batches, not the selectors.
  const selectors = xmlDoc.listSelectors('').length;
  assert.equal(lazy.attempts.filter(attempt => attempt.attempt === 1).length - launchesBefore, 1 + Math.ceil(selectors / LOCATE_BATCH));
});
