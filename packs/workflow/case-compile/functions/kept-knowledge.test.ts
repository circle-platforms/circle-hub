import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { keptWhileUnchanged } from './kept-knowledge.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { parseRuntimeContract, sourceDocument } from './runtime-contract.ts';
import { boundDocument } from './source-materials.ts';
import { CONTRACT_DOC } from './test-support.ts';

test('what is made of the command tree of a run is made once, and anew when a file, the run or the folder is another, or when it failed', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'kept-knowledge-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = async (name: string, text: string): Promise<string> => { await mkdir(join(root, name, 'knowledge'), { recursive: true }); await writeFile(join(root, name, 'knowledge', 'nodes.jsonl'), text); return join(root, name); };
  const kept = keptWhileUnchanged<number>(), one = await folder('one', 'a'), two = await folder('two', 'a');
  let made = 0;
  const read = (directory: string, run = 'r1'): Promise<number> => kept(directory, run, async () => { made += 1; return made; });
  assert.deepEqual([await read(one), await read(one)], [1, 1]);
  await writeFile(join(one, 'knowledge', 'nodes.jsonl'), 'b');
  assert.equal(await read(one), 2, 'another content of the same length');
  await writeFile(join(one, 'knowledge', 'commands.txt'), 'c');
  assert.deepEqual([await read(one), await read(one, 'r2'), await read(two), await read(two)], [3, 4, 5, 5]);
  await assert.rejects(kept(one, 'r1', () => Promise.reject(new Error('unreadable'))), /unreadable/);
  assert.equal(await read(one), 6, 'a failure is not kept');
});

test('a bound document is one frozen object for the same bytes, and only the reading of a frozen contract is kept', () => {
  const bytes = Buffer.from(JSON.stringify(CONTRACT_DOC)), digest = sha256(bytes), document = boundDocument(bytes, digest) as { runtime: Record<string, unknown> };
  assert.equal(boundDocument(Buffer.from(bytes), digest), document);
  assert.throws(() => { document.runtime.minimum_version = 'other'; }, TypeError);
  const [first, second] = [parseRuntimeContract(document), parseRuntimeContract(document)];
  assert.ok(first.ok && second.ok);
  assert.deepEqual(first, parseRuntimeContract(structuredClone(CONTRACT_DOC)));
  assert.equal(first.contract.cleanup, second.contract.cleanup, 'the reading is the same one');
  first.contract.enabled[0]!.authority = null;
  assert.deepEqual(second, parseRuntimeContract(document), 'what a profile leaves out of a method stays with its own reader');
  assert.equal(sourceDocument(first.contract), document);
  const loose = structuredClone(CONTRACT_DOC) as { complete: boolean };
  assert.equal(parseRuntimeContract(loose).ok, true);
  loose.complete = false;
  assert.equal(parseRuntimeContract(loose).ok, false, 'a document that can still be changed is read each time');
});
