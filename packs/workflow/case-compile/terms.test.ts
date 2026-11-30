// The glossary has no word for a workbook as a "volume" (整卷, 交付卷, 不进卷, 本卷, 再交卷): what a member or an administrator reads says 自动化用例 Excel, 上机验证 and 脚本合并 (issue 381).
// This looks at every text file the pack publishes; the embedded copies of other skills (functions/generated) and the typed samples are not this pack's own words.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PACK_DIR, packFiles } from './pack-files.ts';

test('no text of the pack says 卷 for an Excel or for a step of the compile', async () => {
  const own = (await packFiles()).filter((path) => /\.(ts|js|md|json)$/.test(path) && !path.startsWith('functions/generated/') && !path.startsWith('samples/'));
  assert.ok(own.length > 100, 'the files of the pack are listed');
  const hits = own.flatMap((path) => readFileSync(join(PACK_DIR, path), 'utf8').split('\n').flatMap((line, n) => (line.includes('卷') ? [`${path}:${n + 1}`] : [])));
  assert.deepEqual(hits, [], '卷 is not a term: say 自动化用例 Excel, 上机验证 or 脚本合并');
});
