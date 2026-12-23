// The glossary has no word for a workbook as a "volume" (整卷, 交付卷, 不进卷, 本卷, 再交卷): what a user or an administrator reads says 自动化用例 Excel, 测试执行 and 脚本合并 (issue 381).
// Decision 262 (2026-12-18) also retired 「」, 要求项, 原始用例, 自动化测试环境, 上机验证, 重交, 开运行, 严禁, 不得, 至多, 保住 and 写进 from published pack text.
// This looks at every text file the pack publishes; the embedded copies of other skills (functions/generated) and the typed samples are not this pack's own words.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';
import { PACK_DIR, packFiles } from './pack-files.ts';
import { assertEnglish } from './testing/english.ts';

test('no text of the pack says 卷 for an Excel or for a step of the compile', async () => {
  const own = (await packFiles()).filter((path) => /\.(ts|js|md|json)$/.test(path) && !path.startsWith('functions/generated/') && !path.startsWith('samples/'));
  assert.ok(own.length > 100, 'the files of the pack are listed');
  const hits = own.flatMap((path) => readFileSync(join(PACK_DIR, path), 'utf8').split('\n').flatMap((line, n) => (line.includes('卷') ? [`${path}:${n + 1}`] : [])));
  assert.deepEqual(hits, [], '卷 is not a term: say 自动化用例 Excel, 测试执行 or 脚本合并');
});

test('published pack string literals and metadata avoid retired Chinese terms and corner quotes (decision 262)', async () => {
  const retired = ['「', '」', '『', '』', '要求项', '原始用例', '自动化测试环境', '上机验证', '重交', '开运行', '严禁', '不得', '至多', '保住', '写进'] as const;
  // tables/workbook-format.json:12 pins preparation_description matched verbatim by golden and recorded workbooks.
  const pinnedFiles = new Set(['tables/workbook-format.json']);
  const own = (await packFiles()).filter(
    (path) => /\.(ts|js|md|json)$/.test(path) && !path.startsWith('functions/generated/') && !path.startsWith('samples/') && !path.startsWith('examples/') && !pinnedFiles.has(path),
  );
  const hits: string[] = [];
  for (const path of own) {
    const text = readFileSync(join(PACK_DIR, path), 'utf8');
    if (path.endsWith('.ts') || path.endsWith('.js')) {
      const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node): void => {
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
          for (const word of retired) {
            if (node.text.includes(word)) {
              const lc = sf.getLineAndCharacterOfPosition(node.getStart(sf));
              hits.push(`${path}:${lc.line + 1} [${word}]`);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    } else {
      text.split('\n').forEach((line, index) => {
        for (const word of retired) {
          if (line.includes(word)) hits.push(`${path}:${index + 1} [${word}]`);
        }
      });
    }
  }
  assert.deepEqual(hits, [], 'retired terms must not re-enter published case-compile text');
});

test('the declared forms of the tools are in English: a guard prints them for the model that calls a tool', () => {
  const declared = ['tools', 'recompose/tools'].flatMap((folder) => readdirSync(join(PACK_DIR, folder)).filter((name) => name.endsWith('.cli.json')).map((name) => `${folder}/${name}`));
  assert.ok(declared.length > 10, 'the declarations are found');
  for (const path of declared) {
    const { options, forms = [] } = JSON.parse(readFileSync(join(PACK_DIR, path), 'utf8')) as { options: Array<{ placeholder: string | null }>; forms?: Array<{ pairs: Array<{ placeholder: string | null }> }> };
    for (const { placeholder } of [...options, ...forms.flatMap((form) => form.pairs)]) if (placeholder !== null) assertEnglish(placeholder, path);
  }
});

test('Hub check descriptions, code tables, and core validation modules use unified Chinese terminology', () => {
  const retired = ['运行器', '合约', '运行环境配置', '核验', '「', '」', '『', '』', '原始用例', '上机', '测试床'] as const;
  const files = [
    'checks.json',
    'recompose/checks.json',
    'tables/codes.json',
    'tables/recompose-codes.json',
    'functions/checks.ts',
    'functions/block-checks.ts',
    'functions/generate.ts',
    'functions/generate-workbook.ts',
    'functions/workbook.ts',
    'functions/profile.ts',
    'functions/runtime-contract.ts',
    'functions/recompose-check.ts',
    'functions/command-obligations.ts',
  ] as const;
  const hits: string[] = [];
  for (const path of files) {
    const text = readFileSync(join(PACK_DIR, path), 'utf8');
    if (path.endsWith('.ts')) {
      const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node): void => {
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
          for (const word of retired) {
            if (node.text.includes(word)) {
              const lc = sf.getLineAndCharacterOfPosition(node.getStart(sf));
              hits.push(`${path}:${lc.line + 1} [${word}]`);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    } else {
      text.split('\n').forEach((line, index) => {
        for (const word of retired) {
          if (line.includes(word)) hits.push(`${path}:${index + 1} [${word}]`);
        }
      });
    }
  }
  assert.deepEqual(hits, [], 'Hub check metadata and core check modules must use 执行器/执行器规则/测试环境配置/检查');
});
