import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { documentsOf, renderRecomposeTask } from './recompose-task.ts';
import { sizeWords } from './subagent-roles.ts';

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const MAP = '{"root":{}}', SPEC = '# 合成规格\n合成功能不受支持。\n';
async function download(t: { after(run: () => Promise<void>): void }, evidence: boolean): Promise<{ canonical: string; relative: string }> {
  const canonical = await realpath(await mkdtemp(join(tmpdir(), 'cc-recompose-task-')));
  t.after(() => rm(canonical, { recursive: true, force: true }));
  const put = async (file: string, value: unknown): Promise<void> => { await mkdir(dirname(join(canonical, file)), { recursive: true }); await writeFile(join(canonical, file), typeof value === 'string' ? value : JSON.stringify(value)); };
  const rows = [{ slot: 'subject', reference: 'src:' + sha(MAP), file: 'sources/subject.json' }, ...(evidence ? [{ slot: 'evidence', reference: 'src:' + sha(SPEC), file: 'sources/evidence' }] : [])];
  await put('sources.json', rows.map((row) => ({ ...row, label: row.slot === 'subject' ? '合成需求的标题' : null })));
  await put('run.json', { sources: rows.map(({ slot, reference }) => ({ slot, reference, external: slot === 'subject' ? 'agile:mindmap:900001@' + sha(MAP) : 'manual:file:spec/合成规格书.md' })) });
  await put('sources/subject.json', MAP);
  if (evidence) await put('sources/evidence', SPEC);
  await put('knowledge/manual.txt', `# /manual\n  children (1): 部件\n\n# /manual/部件\n· Ref tree:${sha('root')}/manual/部件@${sha('一句')}\n一句\n\n`);
  return { canonical, relative: 'recompose-run' };
}
const task = (documents: Awaited<ReturnType<typeof documentsOf>>): string => renderRecomposeTask({ role: 'compile-recomposer', caseRef: '990000000000000001', itemPath: 'recompose-run/items/01.json', outPath: 'records/01.json', recordPage: 'tools/record-file.md', lookup: 'look up', check: 'check', scope: '合成范围', ...documents }, sizeWords);

test('the task of a recomposer says which bound file is the specification, by its name and its reference, and that the mind map is another thing', async (t) => {
  const text = task(await documentsOf(await download(t, true)));
  assert.ok(text.includes(`- Specification: recompose-run/sources/evidence (合成规格书.md, ${sizeWords(Buffer.byteLength(SPEC))}), reference src:${sha(SPEC)}\n`), text);
  assert.ok(text.includes(`- Whole mind map: recompose-run/sources/subject.json (${sizeWords(MAP.length)})\n`) && !text.includes('合成需求的标题'), text);
  assert.ok(text.includes('- Manual of this build: the folder recompose-run/knowledge/manual. ') && text.includes('\nWhere the two do not agree, the specification takes precedence over the manual.\n\n## Commands\n'), text);
});

test('a run without a specification says so, and a download that does not list its documents says that this is not known', async (t) => {
  assert.ok(task(await documentsOf(await download(t, false))).includes('- Specification: none is bound to this compile.\n'));
  const bare = await realpath(await mkdtemp(join(tmpdir(), 'cc-recompose-task-')));
  t.after(() => rm(bare, { recursive: true, force: true }));
  const unknown = task(await documentsOf({ canonical: bare, relative: 'recompose-run' }));
  assert.ok(unknown.includes('- Specification: not known, because sources.json is missing from the download of the run\n') && !unknown.includes('none is bound'), unknown);
});
