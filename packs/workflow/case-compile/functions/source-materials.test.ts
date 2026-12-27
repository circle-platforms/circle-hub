import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sourceFileName, sourceMaterialNames, readManifestSlots, readSourceManifest, readSourceBytes } from './source-materials.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { assertEnglish } from '../testing/english.ts';
import { englishCallError, formatCallError } from './text.ts';
const a = Buffer.from('{"synthetic":"a"}'), b = Buffer.from('{"synthetic":"b"}'), c = Buffer.from('{"synthetic":"c"}');
test('names use the explicit media declaration and stable collision-free repeated-slot ordinals', () => {
  assert.equal(sourceFileName('contract', 'application/json'), 'contract.json'); assert.equal(sourceFileName('subject', 'text/plain', 1), 'subject.2.txt'); assert.equal(sourceFileName('opaque', 'application/octet-stream'), 'opaque');
  assert.throws(() => sourceFileName('../escape', 'application/json'));
  const rows = [{slot:'subject',reference:`src:${sha256(a)}`,media_type:'application/json'},{slot:'subject',reference:`src:${sha256(b)}`,media_type:'application/json'},{slot:'subject-1',reference:`src:${sha256(c)}`,media_type:'application/json'},{slot:'contract',reference:`src:${sha256(a)}`,media_type:'application/json'},{slot:'record',reference:`rec:${'f'.repeat(64)}`}];
  assert.deepEqual(sourceMaterialNames(rows), ['sources/subject.json','sources/subject.2.json','sources/subject-1.json','sources/subject.json',null]);
});
test('manifest readers consume recorded pointers for both named sources and legacy digest files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-materials-'));
  try {
    await mkdir(join(root, 'sources')); await writeFile(join(root, 'sources', sha256(a)), a); await writeFile(join(root, 'sources', 'profile.json'), b);
    const rows = [{slot:'contract',reference:`src:${sha256(a)}`,file:`sources/${sha256(a)}`},{slot:'profile',reference:`src:${sha256(b)}`,file:'sources/profile.json'},{slot:'record',reference:`rec:${'f'.repeat(64)}`,file:null}];
    await writeFile(join(root, 'sources.json'), JSON.stringify(rows));
    assert.equal((await readSourceManifest(root)).length, 3); assert.deepEqual(Buffer.from(await readSourceBytes(root,'contract')),a); assert.deepEqual(Buffer.from(await readSourceBytes(root,'profile')),b);
    const inputs = await readManifestSlots(root, ['profile', 'contract']);
    assert.deepEqual([...inputs.keys()], ['profile', 'contract']);
    assert.deepEqual(inputs.get('profile'), { file: 'sources/profile.json', reference: rows[1]!.reference, bytes: b });
    assert.deepEqual(inputs.get('contract')!.bytes, a);
    await assert.rejects(readManifestSlots(root, ['missing']));
    await assert.rejects(readManifestSlots(root, ['record']));
    await writeFile(join(root, 'sources.json'), JSON.stringify([...rows, rows[0]]));
    await assert.rejects(readManifestSlots(root, ['contract']));
    await writeFile(join(root, 'sources.json'), JSON.stringify(rows));
    await writeFile(join(root,'sources','profile.json'),'changed'); await assert.rejects(()=>readSourceBytes(root,'profile'));
    assert.deepEqual(inputs.get('profile')!.bytes, b);
    await assert.rejects(readManifestSlots(root, ['contract']));
  } finally { await rm(root,{recursive:true,force:true}); }
});
test('a missing manifest supports the old root JSON layout but invalid or escaping manifests never fall back', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-material-legacy-'));
  try {
    await writeFile(join(root,'contract.json'),a); assert.deepEqual(Buffer.from(await readSourceBytes(root,'contract')),a);
    await writeFile(join(root,'sources.json'),'not JSON'); await assert.rejects(()=>readSourceBytes(root,'contract'));
    await writeFile(join(root,'sources.json'),JSON.stringify([{slot:'contract',reference:`src:${sha256(a)}`,file:'../outside'}])); await assert.rejects(()=>readSourceManifest(root)); assert.deepEqual(await readFile(join(root,'contract.json')),a);
  } finally { await rm(root,{recursive:true,force:true}); }
});
test('manifest file links and source links never provide material bytes', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'cc-material-link-'));
  try {
    await writeFile(join(root,'outside'),a); await mkdir(join(root,'sources'));
    try {
      await symlink(join(root,'outside'),join(root,'sources','linked'));
    } catch (error) {
      if (process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EPERM') {
        t.skip('creating a file symlink needs Windows Developer Mode or elevation');
        return;
      }
      throw error;
    }
    await writeFile(join(root,'sources.json'),JSON.stringify([{slot:'contract',reference:`src:${sha256(a)}`,file:'sources/linked'}])); await assert.rejects(()=>readSourceManifest(root));
    await assert.rejects(readManifestSlots(root, ['contract']));
  } finally { await rm(root,{recursive:true,force:true}); }
});
test('a download a model cannot read is told in English with the file it is about, and the Chinese words stay as they were', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'cc-material-words-')), MEND = '按本次来源清单补齐可读原件并重新下载检查，不猜测或替换文件名';
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'sources')); await writeFile(join(root, 'sources', 'a.json'), a); await symlink(join(root, 'sources', 'a.json'), join(root, 'sources', 'link.json'));
  const row = (over: Record<string, unknown> = {}) => ({ slot: 'contract', reference: `src:${sha256(a)}`, file: 'sources/a.json', ...over });
  const said = async (manifest: unknown, read: () => Promise<unknown> = () => readSourceManifest(root)): Promise<{ chinese: string; english: string }> => {
    await writeFile(join(root, 'sources.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
    try { await read(); } catch (error) { return { chinese: formatCallError(error), english: englishCallError(error) }; }
    throw new Error('the sources were read');
  };
  const cases: Array<[unknown, string, string, (() => Promise<unknown>)?]> = [
    ['{', '来源清单不是完整的 UTF-8 JSON。重新下载并检查 sources.json，不从损坏文本推断文件名', 'sources.json'],
    [{}, `来源清单格式不完整。${MEND}`, 'not a list'],
    [[{ slot: 'contract' }], `来源清单的身份或文件指针不完整。${MEND}`, 'reference'],
    [[row({ file: '../a.json' })], '来源清单中的文件路径越界或不合法。重新下载原始资料，使用清单中的工作目录内相对文件指针', '../a.json'],
    [[row({ file: 'sources/link.json' })], `来源清单不能指向符号链接。${MEND}`, 'sources/link.json'],
    [[row({ file: 'sources' })], `来源清单指向的不是普通文件。${MEND}`, 'not a regular file'],
    [[row({ reference: `src:${sha256(b)}` })], `来源文件与清单摘要不一致。${MEND}`, 'sources/a.json'],
    [[row(), row()], `没有唯一可读的来源槽。${MEND}`, 'exactly one entry', () => readManifestSlots(root, ['contract'])],
    [[row({ file: null })], `没有唯一可读的来源槽。${MEND}`, 'contract', () => readSourceBytes(root, 'contract')],
  ];
  for (const [manifest, chinese, english, read] of cases) {
    const got = await said(manifest, read);
    assert.equal(got.chinese, `参数无效：${chinese}。`);
    assertEnglish(got.english, chinese); assert.ok(got.english.includes(english), got.english);
  }
  await symlink(root, join(root, 'linked')); let linked: unknown;
  try { await readSourceManifest(join(root, 'linked')); } catch (error) { linked = error; }
  assert.equal(formatCallError(linked), '参数无效：来源目录不是普通目录。使用工作目录内的真实来源目录后重试。'); assertEnglish(englishCallError(linked));
});
