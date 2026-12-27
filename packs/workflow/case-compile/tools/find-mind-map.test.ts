import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { DIRECTORY, MIND_MAP_FILE, type TitleSearch } from '../functions/mind-map-title.ts';
import { main } from './find-mind-map.ts';
import type { CallTool } from './open-compile.ts';

const home = process.cwd(), TITLE = 'WIDGET2 支持（Relay）';
afterEach(() => process.chdir(home));
interface Listed { id: string; title: string | null; ancestors: string[]; root: string; listed: boolean }
const doc = (n: number, title: string | null, listed = true): Listed => ({ id: String(900000 + n), title, ancestors: ['合成 10.6'], root: '8100', listed });
/** What the tool prints for this title, where the agile platform has these documents, and how often it read them. */
async function find(documents: Listed[], title = TITLE, complete = true): Promise<{ said: TitleSearch; reads: number }> {
  const out: string[] = [], printed = process.stdout.write;
  let reads = 0;
  const call: CallTool = async (name, args) => {
    if (name === 'get_nodes') return { failed: false, text: '', envelope: { content: { text: JSON.stringify({ roots: [{ id: '8100', title: '合成 10.6' }], documents, repeated: 0, complete }) } } };
    assert.deepEqual([name, args], ['start_run', { pack: 'source-read', inputs: { external: { external: DIRECTORY } } }]);
    reads++;
    return { failed: false, text: '', envelope: { run: { run: 'run_synthetic', sources: [{ slot: 'external', reference: 'src:' + 'a'.repeat(64) }] } } };
  };
  process.stdout.write = ((text: string) => { out.push(text); return true; }) as typeof process.stdout.write;
  try { assert.equal(await main(['--hub', 'http://127.0.0.1:1', '--title', Buffer.from(title).toString('base64'), '--open', 'open-compile.json'], async () => 'synthetic-token', () => call), 0); } finally { process.stdout.write = printed; }
  return { said: JSON.parse(out.join('')) as TitleSearch, reads };
}

// To compile another mind map than the user means costs hours.
test('a title finds the one mind map that has it and none that only resembles it, and the compile that was opened for it goes on with it although another has the title by now', async () => {
  process.chdir(await realpath(await mkdtemp(join(tmpdir(), 'cc-mind-map-'))));
  const others = [...Array.from({ length: 3000 }, (_, n) => doc(1000 + n, `另一份合成脑图 ${n}`)), doc(2, 'WIDGET 2支持（Relay）'), doc(3, 'PLM90638-' + TITLE), doc(4, TITLE + '2'), doc(5, TITLE, false), doc(6, null)];
  const ids = ({ offered }: TitleSearch): string[] => offered.map((one) => one.subject.slice(-1));
  const alike = (await find(others)).said, twice = (await find([...others, doc(1, TITLE), doc(7, TITLE)])).said;
  assert.deepEqual([alike.found, ids(alike).sort(), alike.alike], [undefined, ['2', '3', '4'], true]);
  assert.deepEqual([twice.found, ids(twice), existsSync(MIND_MAP_FILE)], [undefined, ['1', '7'], false]);
  const partly = (await find([...others, doc(1, TITLE)], TITLE, false)).said;
  assert.deepEqual([partly.found?.subject, partly.partly], ['agile:mindmap:900001', true], 'it is taken, and that not all was read is told');
  const { said } = await find([...others, doc(1, 'widget2支持(relay)')], ' WIDGET2  支持（Relay）');
  assert.deepEqual([said.found?.subject, said.offered], ['agile:mindmap:900001', []]);
  writeFileSync('open-compile.json', JSON.stringify({ schema: 'open-compile@1', subject: 'agile:mindmap:900001' }));
  const later = await find([...others, doc(1, TITLE), doc(7, TITLE)]);
  assert.deepEqual([later.said.found?.subject, later.reads], ['agile:mindmap:900001', 0]);
});
