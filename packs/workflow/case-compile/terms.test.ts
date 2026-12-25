// The glossary has no word for a workbook as a "volume" (整卷, 交付卷, 不进卷, 本卷, 再交卷): what a user or an administrator reads says 自动化用例 Excel, 测试执行 and 脚本合并 (issue 381).
// Decision 262 (2026-12-18) also retired the words of RETIRED from published pack text.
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

/** The words that the glossary has retired for what people read (section "Source and reference ownership" of AGENTS.md, decision 262b). 计划 stays where it means an intention alone; no text of the pack has it so today. 写手册 and 继续编写 have two of the words by accident. */
const RETIRED = /「|」|『|』|要求项|原始用例|自动化测试环境|床|上机|运行器|写手(?!册)|审核员|重组员|分析员|返工|裁定|收尾|编译包|任务包|换包|(?<!继)续编|任务书|核对|核验|校验|审校|归因|归责|盲审|结转|重交|开运行|回话|说法|写进|记进|不得|至多|严禁|保住|未运行|无结论|待定问题|使用者|成员|通用技能|自检|交卷|出卷|整卷|计划/g;
/** Where such a word stays: the file, the top-level declaration it stands in or the very words around it, and why. An entry that nothing needs any more fails the test. */
const KEPT: ReadonlyArray<readonly [path: string, what: string, why: string]> = [
  ['tables/workbook-format.json', '上机前清理：运行环境配置声明的调用，不属于这条原始用例', 'golden and recorded workbooks have this text of preparation_description word for word'],
  ['SKILL.md', '使用者决定：', 'the head of a decision in a scope.md of an earlier release, which is still read'],
  ['functions/authoring-brief.ts', 'USER_DECISION_PREFIXES', 'the same head, as the program reads it'],
  ['functions/delivery.ts', 'CONFLICT_CLOSINGS_BEFORE', 'closings as the states of 3.42.0 and before have them'],
  ['functions/delivery.ts', 'UNSUPPORTED_CLOSING_BEFORE', 'a closing as the states before 3.42.1 have it'],
  ['functions/round-position.ts', 'JEV_KEY_STOP', 'the head of a stop in a state from before the kind of a stop was recorded'],
  ['functions/round-position.ts', 'JEV_KEY_LOCAL_STOP', 'the same'],
  ['functions/round-position.ts', 'PLUMB_REFUSED_STOP', 'the same'],
  ['functions/own-words.ts', 'OWN_WORDS', 'the words themselves that a sentence for people is sent back for'],
  ['functions/step-text.ts', 'WORKINGS', 'the words themselves that no text of a step in the workbook may have'],
  ['functions/step-text.ts', 'ROUNDS_AND_RECORD', 'the same for a comment of a program'],
  ['functions/step-text.ts', 'ACTS', 'the verbs by which the act of a step is found in what a plan says of it, whatever words that plan chose'],
  ['functions/step-text.ts', 'LOOKS', 'the verbs of such an act that only looks'],
  ['functions/step-text.ts', 'GROUND_ENDS', 'the words by which a ground is told that names the workings of a compile'],
  ['functions/step-text.ts', 'QUOTES', 'the quotation marks that a plan of an earlier release has'],
  ['functions/subagent-roles.ts', '保真核对', 'a name of the stage that the task tool takes from its caller'],
  ['tools/task-brief.ts', '保真核对', 'the usage lists the names that the tool takes'],
  ['tools/case-writers/extension.ts', '返工的规矩', 'the task of a writer, which a model alone reads: it is to be written in English, not in other Chinese words'],
  ['../../skill/case-fidelity/functions/modules/fidelity-audit/core.ts', 'AUDIT_RULES_V2', 'the digest of a scenario-fidelity-brief@2 in a recorded submission is worked out from these very words'],
  ['../../skill/case-fidelity/functions/modules/fidelity-audit/core.ts', 'POLICY_V2', 'the same digest'],
  ['../../skill/case-fidelity/functions/modules/fidelity-audit/core.ts', 'digestV2', 'the same digest'],
];
/** What is published beside this pack and speaks to the same people: its stages, and the skills that its subagents and checks come from. */
const BESIDE = ['recompose', 'adjudicate', 'authority', 'review', '../../skill/case-fidelity', '../../skill/failure-attribution', '../../skill/command-tools'] as const;

test('published string literals and metadata of the pack, its stages and its skills avoid retired Chinese terms and corner quotes (decision 262)', async () => {
  const listed = (folder: string): string[] => ['pack.json', ...(JSON.parse(readFileSync(join(PACK_DIR, folder, 'pack.json'), 'utf8')) as { files: Array<{ path: string }> }).files.map(({ path }) => path)].map((path) => `${folder}/${path}`);
  const own = ['pack.json', ...(await packFiles()), ...BESIDE.flatMap(listed)].filter((path) => /\.(ts|js|md|json)$/.test(path) && !/(?:^|\/)(?:functions\/generated|samples|examples)\//.test(path));
  const hits: string[] = [], needed = new Set<string>();
  const look = (path: string, line: number, text: string, declared?: string): void => {
    let rest = text;
    for (const [file, what] of KEPT) if (file === path && rest.search(RETIRED) !== -1 && (what === declared || rest.includes(what))) { needed.add(`${file} ${what}`); rest = what === declared ? '' : rest.replaceAll(what, ''); }
    for (const [word] of rest.matchAll(RETIRED)) hits.push(`${path}:${line} [${word}]`);
  };
  for (const path of own) {
    const text = readFileSync(join(PACK_DIR, path), 'utf8');
    if (text.search(RETIRED) === -1) continue;
    if (path.endsWith('.ts') || path.endsWith('.js')) {
      const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node, declared?: string): void => {
        const name = (ts.isVariableDeclaration(node) && ts.isSourceFile(node.parent.parent.parent)) || (ts.isFunctionDeclaration(node) && ts.isSourceFile(node.parent)) ? node.name?.getText(sf) : declared;
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) look(path, sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, node.text, name);
        ts.forEachChild(node, (child) => visit(child, name));
      };
      visit(sf);
    } else text.split('\n').forEach((line, index) => look(path, index + 1, line));
  }
  assert.deepEqual(hits, [], 'retired terms must not re-enter published text');
  assert.deepEqual(KEPT.filter(([path, what]) => !needed.has(`${path} ${what}`)), [], 'an exception that nothing needs any more is taken out');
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
