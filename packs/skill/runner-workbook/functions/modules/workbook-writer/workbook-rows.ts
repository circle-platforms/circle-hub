import { fillTemplate, readTemplate, TemplateError, type ScriptSheet, type TemplateBook } from './workbook-template.ts';

export const PATH_SEPARATOR = '>';

export class WorkbookCellError extends Error {
  readonly pointer: string;
  readonly rule: string;
  constructor(pointer: string, message: string, rule = 'generation') { super(message); this.name = 'WorkbookCellError'; this.pointer = pointer; this.rule = rule; }
}

export interface WorkbookAssertionCell { object: string; method: string; g: string; h?: string; i?: string; includeBlockCols?: boolean }
export interface WorkbookStepRow { description?: string; object: string; method: string; g: string; h?: string; i?: string; includeBlockCols?: boolean; assertions: readonly WorkbookAssertionCell[] }
/** preparation: calls a deployment declares to run once before the first case of a workbook, given on that case. */
export interface WorkbookCaseRowsInput { autoid: string; path: string | null; priority: string | number; statementStart: number; steps: readonly WorkbookStepRow[]; preparation?: { statementStart: number; steps: readonly WorkbookStepRow[] } }

/** What a cell of the workbook cannot hold of a text, said with its place in the text; null where it holds all of it. message is for people, english for the model that wrote the text. */
export function cellTextProblem(text: string, maxCellChars: number): { rule: string; message: string; english: string } | null {
  const refuse = (message: string, english: string, rule = 'generation') => ({ rule, message, english });
  if (text.length > maxCellChars) return refuse(`有 ${text.length} 个字符，一个单元格最多 ${maxCellChars} 个`, `has ${text.length} characters, and a cell holds ${maxCellChars}`);
  if (text.startsWith('=')) return refuse('以 = 开头，会被当作公式', 'begins with =, which a cell takes for a formula');
  const control = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\uFFFE\uFFFF]/.exec(text), code = control?.[0].charCodeAt(0) ?? 0;
  if (control) {
    const name = `U+${code.toString(16).toUpperCase().padStart(4, '0')}`, letter = code === 8 ? 'b' : code === 12 ? 'f' : null;
    return refuse(`第 ${control.index + 1} 个字符是控制字符 ${name}，单元格放不下${letter ? `；JSON 里的 \\${letter} 就是这个字符，要写反斜杠加字母时，JSON 里写两个反斜杠` : ''}`,
      `has the control character ${name} at character ${control.index + 1}, which no cell holds${letter ? `: \\${letter} in JSON is that character, and a backslash with the letter is written with two backslashes there` : ''}`);
  }
  if (!text.isWellFormed()) return refuse('含有不完整的字符（单独的代理项）', 'holds half of a character (a lone surrogate)');
  const escape = /_x[0-9a-fA-F]{4}_/.exec(text);
  return escape ? refuse(`xstring_escape：第 ${escape.index + 1} 个字符起的 ${escape[0]} 会被表格软件当作转义，读出来不是原文`, `has ${escape[0]} at character ${escape.index + 1}, which spreadsheet software reads as an escape`, 'xstring_escape') : null;
}

/** Escape one inline-string cell value, refusing control chars, formulas, oversized text, and OOXML _xNNNN_ forms. */
export function escapeWorkbookCell(text: string, at: string, maxCellChars: number): string {
  const problem = typeof text === 'string' ? cellTextProblem(text, maxCellChars) : { rule: 'generation', message: '不是文字' };
  if (problem) throw new WorkbookCellError(at, `单元格文字${problem.message}；不作静默修复`, problem.rule);
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;').replaceAll('\r', '&#13;');
}

export const pathCell = (path: unknown): string | null =>
  Array.isArray(path) && path.length > 0 && path.every((v) => typeof v === 'string') ? path.join(PATH_SEPARATOR) : null;

export const stepDescription = (path: string | null, description: string | undefined): string =>
  [path, description].filter((value) => value !== null && value !== undefined).join('\n');

/** What the first row says of the workbook, for the people who read it: who made it and for which build. The run that it belongs to is bound by the digest of the identity row, and its number tells these readers nothing. */
export const describedRun = (generator: string, build: string): string =>
  `Author         : ${generator}\n构建 ${build}`;

export const closingRow = (row: readonly string[]): Array<string | number> =>
  row.map((value, column) => (column === 2 && value !== '' ? Number(value) : value));

const stepOrAssertionCols = (row: WorkbookStepRow | WorkbookAssertionCell): Array<string | number> =>
  [row.object, row.method, row.g, ...(row.includeBlockCols ? [row.h ?? '', row.i ?? ''] : [])];

/**
 * Assemble A-I worksheet rows for one verified case without inspecting or inventing semantic fields. Preparation rows open the
 * case: the runner executes rows only inside a case and replays an initialization row before every case, so a call that is to
 * run once is written as the first rows of the first case. They carry the case's identity cells and a statement range of
 * their own; the case's steps keep the numbers and descriptions they have without them.
 */
export function assembleCaseRows(input: WorkbookCaseRowsInput): Array<Array<string | number>> {
  const rows: Array<Array<string | number>> = [];
  const preparation = input.preparation?.steps ?? [];
  for (const [i, step] of preparation.entries()) rows.push([i === 0 ? input.autoid : '', i === 0 ? input.priority : '', input.preparation!.statementStart + i, step.description ?? '', ...stepOrAssertionCols(step)]);
  const opens = preparation.length === 0;
  let statement = input.statementStart;
  for (const [i, step] of input.steps.entries()) {
    rows.push([opens && i === 0 ? input.autoid : '', opens && i === 0 ? input.priority : '', statement++, stepDescription(i === 0 ? input.path : null, step.description), ...stepOrAssertionCols(step)]);
    for (const assertion of step.assertions) rows.push(['', '', statement++, '', ...stepOrAssertionCols(assertion)]);
  }
  return rows;
}

/** Render deterministic XLSX bytes from assembled case rows and the runner template. */
export function renderWorkbookXlsx(options: {
  book: TemplateBook & { closing_row: readonly string[] };
  identity: Record<string, string>;
  description: string;
  cases: readonly WorkbookCaseRowsInput[];
  requirements?: string[][];
  scripts?: ScriptSheet;
  maxRows: number;
  maxCellChars: number;
}): Uint8Array {
  const rows: Array<Array<string | number>> = [['', '', 0, options.description]];
  for (const item of options.cases) rows.push(...assembleCaseRows(item), []);
  rows.push(closingRow(options.book.closing_row));
  if (rows.length > options.maxRows || (options.requirements?.length ?? 0) > options.maxRows) {
    throw new WorkbookCellError('/rows', `工作簿 ${rows.length} 行，超过本包上限 ${options.maxRows} 行；把脑图拆成几份分别上传、各开一次运行，或填 autoid 一次编一条`);
  }
  try {
    const template = readTemplate(options.book);
    if (template.members.length < 1 || template.members.length > 65535) throw new WorkbookCellError('/profile/workbook/template', '运行器模板的 ZIP 成员数不在 1..65535 范围内');
    const seen = new Set<string>();
    for (const m of template.members) {
      const segs = m.name.split('/');
      if (seen.has(m.name) || m.name.includes('\\') || m.name.includes('\0') || segs.some((s) => s === '' || s === '.' || s === '..')) {
        throw new WorkbookCellError('/profile/workbook/template', `运行器模板的 ZIP 成员名不是唯一的相对路径：${JSON.stringify(m.name)}`);
      }
      if (Buffer.byteLength(m.name, 'utf8') > 65535 || m.bytes.length > 0xffffffff) throw new WorkbookCellError('/profile/workbook/template', '运行器模板的 ZIP 成员名或字节超过 ZIP32 STORE 上限');
      seen.add(m.name);
    }
    return fillTemplate(template, options.identity, rows, (text, at) => escapeWorkbookCell(text, at, options.maxCellChars), options.requirements, options.scripts);
  } catch (error) {
    if (error instanceof TemplateError) throw new WorkbookCellError('/profile/workbook/template', error.message);
    throw error;
  }
}
