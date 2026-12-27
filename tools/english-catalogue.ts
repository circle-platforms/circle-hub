// Which sentences of the Hub have no English (decision 407). The Hub throws and stores Chinese; a model reads the English that
// hub/server/english/ has for each sentence. This reads the sources below, takes every text with Chinese characters as a message with
// {0}, {1} … for what is filled in, and compares them with the catalogue.
//
//   node tools/english-catalogue.ts                    the sentences without an entry, with where they stand, and the entries nothing says any more
//   node tools/english-catalogue.ts --packs            the same for the packs: what their functions and declarations say, and tables/english.json
//   node tools/english-catalogue.ts [--packs] --json   as JSON
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { PACK_ENGLISH, PackEnglish } from '../contracts/src/sentences.ts';
import { CATALOGUE } from '../hub/server/english/catalogue.ts';

const ROOT = resolve(import.meta.dirname, '..');
/** Where the Hub writes what one of its six tools can say. */
const FOLDERS = ['hub/dispatch', 'hub/leases', 'hub/runs', 'hub/refs', 'hub/connectors', 'hub/rules', 'hub/records', 'hub/requests', 'hub/knowledge', 'hub/jev', 'contracts/src'];
const FILES = ['hub/server/docs.ts', 'hub/server/kits.ts', 'hub/server/run-export.ts', 'hub/server/local-tools.ts', 'hub/server/pack-bundle.ts', 'hub/server/assemble/environment-documents.ts', 'hub/server/assemble/notes.ts', 'hub/server/assemble/hub.ts', 'hub/server/mcp.ts', 'hub/server/tools.ts', 'hub/server/mcp-resources.ts', 'hub/server/capacity.ts', 'hub/server/components.ts', 'hub/server/personal-sync.ts', 'hub/server/sync-discovery.ts', 'hub/server/version-notes.ts', 'hub/server/readers.ts', 'hub/server/call-diagnostics.ts'];
/** Files whose sentences only people read, or that hold none: commands of an administrator, the console's sign-in, what a producer writes into the knowledge, patterns, test helpers. */
const FOR_PEOPLE = new Set(['hub/records/scan.ts', 'hub/refs/skill-lazy-support.ts', 'hub/knowledge/cli.ts', 'hub/knowledge/test-support.ts', 'hub/knowledge/counts-test-support.ts', 'hub/knowledge/sync.ts', 'hub/knowledge/sync-checkpoint.ts', 'hub/knowledge/sync-schedule.ts', 'hub/knowledge/produce.ts', 'hub/knowledge/seed.ts', 'hub/knowledge/seedling.ts', 'hub/knowledge/calibration.ts', 'hub/knowledge/reproject.ts', 'hub/knowledge/verify.ts', 'hub/knowledge/cache-manifests.ts', 'hub/knowledge/source-archive.ts', 'hub/records/migrations.ts', 'hub/records/password.ts', 'hub/records/vault.ts', 'hub/records/member-deletions.ts', 'hub/records/bot-store.ts', 'hub/jev/scripted.ts', 'contracts/src/fixtures.ts', 'contracts/src/feeding-fixtures.ts', 'hub/runs/packs/validate.ts', 'hub/runs/packs/imports.ts', 'hub/runs/packs/directory.ts', 'hub/runs/packs/samples.ts', 'hub/runs/packs/embedded.ts', 'hub/runs/packs/extract.ts', 'hub/runs/packs/tree.ts', 'hub/runs/packs/problems.ts']);

const HAN = /[\u3400-\u9fff]/;
/** The source of a pattern and no sentence: it has a class of characters that it leaves out. */
const PATTERN = /\[\^/;

export interface Sentence { readonly text: string; readonly at: string }

const isText = (node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral | ts.TemplateExpression => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node);
const isSum = (node: ts.Node): node is ts.BinaryExpression => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;
const bare = (node: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(node) ? bare(node.expression) : node);
const holdsText = (node: ts.Node): boolean => isText(node) || (isSum(node) && (holdsText(bare(node.left)) || holdsText(bare(node.right))));

/** The pieces of a text in their order: what is written, and the expressions that are filled in. A sum of texts is one text. */
function pieces(node: ts.Expression): Array<string | ts.Expression> {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.flatMap((span) => [span.expression, span.literal.text])];
  if (!isSum(node)) return [node];
  const side = (part: ts.Expression): Array<string | ts.Expression> => { const inner = bare(part); return isText(inner) || (inner === part && isSum(inner) && holdsText(inner)) ? pieces(inner) : [part]; };
  return [...side(node.left), ...side(node.right)];
}

/** The texts with Chinese characters of one source, as the catalogue has them. */
export function sentencesOf(path: string, source: string): Sentence[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: Sentence[] = [];
  const visit = (node: ts.Node): void => {
    if (isText(node) || (isSum(node) && holdsText(node))) {
      let text = '', holes = 0;
      const inner: ts.Expression[] = [];
      for (const piece of pieces(node)) if (typeof piece === 'string') text += piece; else { text += `{${holes++}}`; inner.push(piece); }
      if (HAN.test(text) && !PATTERN.test(text)) out.push({ text, at: `${path}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}` });
      inner.forEach(visit);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

const sources = (folder: string): string[] => readdirSync(join(ROOT, folder), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') && !entry.name.startsWith('testing-'))
  .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)))
  .filter((path) => !path.includes('/testing/'));

/** Every file whose sentences a model can be told. */
export const spokenFiles = (): string[] => [...FOLDERS.flatMap(sources), ...FILES].filter((path) => !FOR_PEOPLE.has(path)).sort();

export interface Gaps { readonly missing: Sentence[]; readonly unused: string[] }

export function gaps(): Gaps {
  const seen = new Set<string>(), missing: Sentence[] = [];
  for (const path of spokenFiles()) for (const sentence of sentencesOf(path, readFileSync(join(ROOT, path), 'utf8'))) {
    if (seen.has(sentence.text)) continue;
    seen.add(sentence.text);
    if (!Object.hasOwn(CATALOGUE, sentence.text)) missing.push(sentence);
  }
  return { missing, unused: Object.keys(CATALOGUE).filter((text) => !seen.has(text)) };
}

/** The same of a pack: what the steps of a workbook say, which people read in Chinese, and the patterns that take such a text apart. */
const PACK_FOR_PEOPLE = new Set(['packs/workflow/case-compile/functions/step-text.ts']);
/** The declarations of a pack, and the fields in them that a model reads: what the pack and its inputs are, what a check is called, what to do about a code. */
const DECLARED: ReadonlyArray<readonly [file: string, fields: readonly string[]]> = [
  ['pack.json', ['description']], ['workflow.json', ['description', 'item_label']], ['system.json', ['description']],
  ['requirements.json', ['name', 'description']], ['checks.json', ['title']],
];
const TABLE_FIELDS = ['fix', 'message', 'missing', 'next_action'];

function declaredIn(path: string, value: unknown, fields: readonly string[], key = ''): Sentence[] {
  if (typeof value === 'string') return fields.includes(key) && HAN.test(value) ? [{ text: value, at: path }] : [];
  if (Array.isArray(value)) return value.flatMap((entry) => declaredIn(path, entry, fields, key));
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([name, entry]) => declaredIn(path, entry, fields, name));
}

/** The modules a declaration names, and what they import inside the pack. A product pack answers a run only when it chooses the build: its other functions make the knowledge. */
function functionsOf(directory: string, kind: string): string[] {
  const named = new Set<string>();
  const collect = (value: unknown): void => {
    if (typeof value === 'string') { if (/^functions\/.+\.ts$/.test(value)) named.add(join(directory, value)); }
    else if (value !== null && typeof value === 'object') Object.values(value).forEach(collect);
  };
  for (const file of ['workflow.json', 'checks.json', 'requirements.json', 'product.json', 'system.json', 'skill.json']) if (existsSync(join(directory, file))) {
    const declared = JSON.parse(readFileSync(join(directory, file), 'utf8')) as { select_build?: unknown };
    collect(kind === 'product' ? declared.select_build : declared);
  }
  const seen = new Set<string>(), open = [...named];
  for (let path = open.pop(); path !== undefined; path = open.pop()) {
    if (seen.has(path) || !path.startsWith(directory) || !existsSync(path)) continue;
    seen.add(path);
    for (const { fileName } of ts.preProcessFile(readFileSync(path, 'utf8'), true, true).importedFiles) if (fileName.startsWith('.')) open.push(join(dirname(path), fileName));
  }
  return [...seen].sort();
}

/** `table`: the pack has a tables/english.json. */
export interface PackGaps extends Gaps { readonly pack: string; readonly table: boolean }

/** What a pack says and has no English for. A sentence that is the Hub's too needs no entry of the pack's own. */
export function packGaps(root = ROOT): PackGaps[] {
  const out: PackGaps[] = [];
  // A workflow pack may hold others, each in a directory of its own with its own declarations.
  const manifests = readdirSync(join(root, 'packs'), { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith(`${sep}pack.json`)).sort();
  for (const directory of manifests.map((path) => join(root, 'packs', dirname(path)))) {
    const kind = relative(join(root, 'packs'), directory).split(sep)[0]!;
    const said: Sentence[] = functionsOf(directory, kind).filter((path) => !PACK_FOR_PEOPLE.has(relative(root, path).split(sep).join('/'))).flatMap((path) => sentencesOf(relative(root, path), readFileSync(path, 'utf8')));
    for (const [file, fields] of DECLARED) if (existsSync(join(directory, file))) said.push(...declaredIn(relative(root, join(directory, file)), JSON.parse(readFileSync(join(directory, file), 'utf8')), fields));
    if (kind === 'workflow') for (const folder of ['tables', 'policies']) if (existsSync(join(directory, folder))) for (const name of readdirSync(join(directory, folder))) {
      const path = join(directory, folder, name);
      if (name.endsWith('.json') && relative(directory, path) !== PACK_ENGLISH) said.push(...declaredIn(relative(root, path), JSON.parse(readFileSync(path, 'utf8')), TABLE_FIELDS));
    }
    const table = join(directory, PACK_ENGLISH);
    const own = existsSync(table) ? PackEnglish.parse(JSON.parse(readFileSync(table, 'utf8'))).sentences : {};
    const texts = new Map(said.map((sentence) => [sentence.text, sentence]));
    out.push({ pack: relative(join(root, 'packs'), directory), table: existsSync(table), missing: [...texts.values()].filter(({ text }) => !Object.hasOwn(own, text) && !Object.hasOwn(CATALOGUE, text)), unused: Object.keys(own).filter((text) => !texts.has(text)) });
  }
  return out;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const found: Gaps[] = process.argv.includes('--packs') ? packGaps() : [gaps()];
  if (process.argv.includes('--json')) console.log(JSON.stringify(process.argv.includes('--packs') ? found : found[0], null, 1));
  else for (const group of found) {
    for (const { text, at } of group.missing) console.log(`no English  ${at}  ${text}`);
    for (const text of group.unused) console.log(`not said any more  ${text}`);
    if ('pack' in group ? group.missing.length + group.unused.length > 0 : true) console.log(`${'pack' in group ? `${String(group.pack)}: ` : ''}${group.missing.length} without English, ${group.unused.length} not said any more`);
  }
  process.exitCode = found.every((group) => group.missing.length + group.unused.length === 0) ? 0 : 1;
}
