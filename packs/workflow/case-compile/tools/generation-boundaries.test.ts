import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { unzipSync, zipSync } from 'fflate';
import { generationFixture } from '../testing/workbook.ts';
import { GenerationError, generateWorkbook } from '../functions/generate.ts';
import { CallFailure, callFailureData, formatCallError } from '../functions/text.ts';
import { readTemplate } from '../functions/generated/skills/runner-workbook/workbook-writer/workbook-template.ts';
import { generateWorkbookFile } from '../functions/generate-workbook.ts';

test('generation errors keep their public identity and explicitly classify the declared input constraint', () => {
  const error = new GenerationError('/fields/title', 'synthetic generation fact', 'xstring_escape');
  assert.equal(error.name, 'GenerationError'); assert.equal(error.rule, 'xstring_escape'); assert.equal(error.pointer, '/fields/title');
  assert.equal(error.message, '/fields/title：synthetic generation fact');
  assert.ok(error instanceof CallFailure); assert.equal(callFailureData(error).category, 'invalid_parameters');
  const input = generationFixture(); input.fields.title = '=synthetic';
  assert.throws(() => generateWorkbook(input), (error: unknown) => error instanceof GenerationError && error.category === 'invalid_parameters' && error.path === error.pointer);
});

test('a readable template with an invalid ZIP member is refused at the declared template boundary', () => {
  const input = generationFixture(), original = input.profile.workbook.template!;
  const members = unzipSync(Buffer.from(original.xlsx_base64, 'base64')); members['../synthetic-extra'] = Buffer.from('synthetic');
  const bytes = zipSync(members);
  input.profile.workbook.template = { sha256: createHash('sha256').update(bytes).digest('hex'), xlsx_base64: Buffer.from(bytes).toString('base64') };
  assert.doesNotThrow(() => readTemplate(input.profile.workbook));
  assert.throws(() => generateWorkbook(input), (error: unknown) => error instanceof GenerationError && error.category === 'invalid_parameters' && error.pointer === '/profile/workbook/template' && error.message.includes('../synthetic-extra'));
});

test('workbook input reads retain the real flag and filesystem refusal instead of InputFileError', async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'typed-generation-files-')); t.after(() => rm(scratch, { recursive: true, force: true }));
  const paths: Record<string, string> = {};
  for (const flag of ['run', 'result', 'submission', 'contract', 'profile', 'inventory']) { const path = join(scratch, flag + '.json'); paths[flag] = flag === 'run' ? scratch : path; if (flag !== 'run') await writeFile(path, '{}'); }
  const runCall = (runDir = paths.run!) => generateWorkbookFile({ runDir, resultPath: paths.result!, submissionPath: paths.submission!, contractPath: paths.contract, profilePath: paths.profile, inventoryPath: paths.inventory, outPath: join(scratch, 'new.xlsx') }).then(() => '', (error) => formatCallError(error));
  const missing = await runCall();
  assert.match(missing, /^不存在：找不到 --run 目录里的 run\.json 文件/); assert.match(missing, /合法写法：--run/);
  await writeFile(join(scratch, 'run.json'), Buffer.from([0xff]));
  const encoding = await runCall();
  assert.match(encoding, /^参数无效：--run/); assert.match(encoding, /UTF-8/);
  await writeFile(join(scratch, 'run.json'), '{');
  const syntax = await runCall();
  assert.match(syntax, /^参数无效：--run/); assert.match(syntax, /JSON/);
  assert.doesNotMatch(missing + encoding + syntax, /缺少结构化错误原因/);
  const file = await runCall(join(scratch, 'run.json'));
  assert.ok(file.startsWith(`参数无效：--run ${join(scratch, 'run.json')} 不是普通目录。`), file);
  assert.ok(file.trimEnd().endsWith("合法写法：--run '<运行目录>'（放 run.json 的目录，不是 run.json 文件）。"), file);
  assert.equal(file.trim().split('\n').length, 1);
});
