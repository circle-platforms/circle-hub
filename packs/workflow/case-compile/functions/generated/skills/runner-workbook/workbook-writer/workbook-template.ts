import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import FORMAT from './format.json' with { type: 'json' };
import { zipStore } from './zip-store.ts';
const isRecord = (value: unknown): value is { [key: string]: unknown } => typeof value === 'object' && value !== null && !Array.isArray(value);

export interface TemplateDoc { sha256: string; xlsx_base64: string }
export interface TemplateBook { sheet: string; header: string[]; identity_marker: string; range_name: string; template?: TemplateDoc }
export interface WorkbookTemplate {
  members: ReadonlyArray<{ name: string; bytes: Buffer }>;
  relationships: ReadonlyArray<{ source: string; id: string; type: string; target: string }>;
  sheet: string; headerRow: number; lastRow: number;
  identity: [string, string, string];
}
export class TemplateError extends Error { constructor(message: string) { super(message); this.name = 'TemplateError'; } }
const refuse = (message: string): never => { throw new TemplateError(message); };

function zipMembers(bytes: Buffer): Array<{ name: string; bytes: Buffer }> {
  let end = bytes.length - 22; while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) refuse('运行器模板不是 ZIP 文件');
  const count = bytes.readUInt16LE(end + 10); let at = bytes.readUInt32LE(end + 16);
  const out: Array<{ name: string; bytes: Buffer }> = [];
  for (let i = 0; i < count; i++) {
    if (bytes.readUInt32LE(at) !== 0x02014b50) refuse('运行器模板的 ZIP 目录不完整');
    const method = bytes.readUInt16LE(at + 10), packed = bytes.readUInt32LE(at + 20), size = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28), extra = bytes.readUInt16LE(at + 30), comment = bytes.readUInt16LE(at + 32), offset = bytes.readUInt32LE(at + 42);
    const name = bytes.toString('utf8', at + 46, at + 46 + nameLength);
    const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28);
    if (size > FORMAT.max_workbook_bytes) refuse('运行器模板的成员超出本包字节上限');
    const body = bytes.subarray(start, start + packed);
    const content = method === 0 ? Buffer.from(body) : method === 8 ? inflateRawSync(body, { maxOutputLength: FORMAT.max_workbook_bytes }) : refuse('运行器模板用了不支持的 ZIP 压缩方法');
    if (content.length !== size) refuse('运行器模板的成员长度不符');
    out.push({ name, bytes: content }); at += 46 + nameLength + extra + comment;
  }
  return out;
}
const decoded = (text: string) => text.replace(/&#(\d+);|&#x([0-9a-fA-F]+);|&(amp|lt|gt|quot|apos);/g, (_, decimal, hex, name) => decimal ? String.fromCodePoint(Number(decimal)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[name]);
function rowTexts(sheet: string, number: number): Map<string, string> {
  const start = sheet.indexOf(`<row r="${number}"`); if (start < 0) refuse(`运行器模板没有第 ${number} 行`);
  const row = sheet.slice(start, sheet.indexOf('</row>', start)); const out = new Map<string, string>();
  for (const match of row.matchAll(/<c r="([A-Z]+)\d+"[^>]*>(?:<is><t[^>]*>([\s\S]*?)<\/t><\/is>)?/g)) out.set(match[1], decoded(match[2] ?? ''));
  return out;
}
const cache = new Map<string, WorkbookTemplate>();
export function readTemplate(book: TemplateBook): WorkbookTemplate {
  const doc = book.template;
  if (!isRecord(doc) || typeof doc.sha256 !== 'string' || typeof doc.xlsx_base64 !== 'string') return refuse('运行配置没有运行器模板；管理员把模板写进 runtime-profile 的 workbook.template 后重开运行');
  const key = JSON.stringify([doc.sha256, book.sheet, book.header, book.identity_marker, book.range_name]);
  const known = cache.get(key); if (known) return known;
  const bytes = Buffer.from(doc.xlsx_base64, 'base64');
  if (createHash('sha256').update(bytes).digest('hex') !== doc.sha256) refuse('运行器模板的字节与配置写的摘要不符');
  const members = zipMembers(bytes), text = (name: string) => (members.find((member) => member.name === name) ?? refuse(`运行器模板缺 ${name}`)).bytes.toString('utf8');
  const workbook = text('xl/workbook.xml'), sheet = text(FORMAT.worksheet_part);
  const open = `<definedName name="${book.range_name}">`, from = workbook.indexOf(open); if (from < 0) refuse(`运行器模板没有定义名 ${book.range_name}`);
  const range = /^'?(.+?)'?!\$A\$(\d+):\$I\$(\d+)$/.exec(decoded(workbook.slice(from + open.length, workbook.indexOf('</definedName>', from))));
  if (!range || range[1] !== book.sheet || range[2] !== range[3]) return refuse(`运行器模板的 ${book.range_name} 没有指向表 ${book.sheet} 的一行九列表头`);
  const headerRow = Number(range[2]), header = rowTexts(sheet, headerRow);
  if (book.header.some((value, column) => header.get(String.fromCharCode(65 + column)) !== value)) refuse('运行器模板的表头和配置不一致');
  const first = rowTexts(sheet, 1), identity: [string, string, string] = [first.get('A') ?? '', first.get('B') ?? '', first.get('C') ?? ''];
  if (identity[0] !== book.identity_marker) refuse('运行器模板第一行没有身份标记');
  const lastRow = Number(/^<row r="(\d+)"/.exec(sheet.slice(sheet.lastIndexOf('<row r="')))?.[1] ?? 0);
  const relations = (name: string, source: string) => [...text(name).matchAll(/<Relationship\b([^>]*?)\/?>/g)].map((match) => { const attribute = (key: string) => new RegExp(`\\b${key}="([^"]*)"`).exec(match[1])?.[1] ?? ''; return { source, id: attribute('Id'), type: attribute('Type'), target: attribute('Target') }; });
  const read = { members, relationships: [...relations('_rels/.rels', ''), ...relations('xl/_rels/workbook.xml.rels', 'xl/workbook.xml')], sheet, headerRow, lastRow, identity };
  cache.set(key, read); return read;
}
export const REQUIREMENTS_PART = 'xl/worksheets/sheet2.xml';
export const REQUIREMENTS_ID = 'rIdRequirements';
export type CellText = (text: string, at: string) => string;
const CELL = /<c r="([A-I])(\d+)"((?: s="\d+")?)[^>]*?(?:\/>|><\/c>)/g;
function filledRow(row: string, values: ReadonlyArray<string | number>, text: CellText): string {
  const placed = new Set<string>();
  const out = row.replace(CELL, (cell, column: string, number: string, style: string) => {
    placed.add(column); const value = values[column.charCodeAt(0) - 65];
    if (value === undefined || value === '') return cell;
    return typeof value === 'number' ? `<c r="${column}${number}"${style} t="n"><v>${value}</v></c>` : `<c r="${column}${number}"${style} t="inlineStr"><is><t xml:space="preserve">${text(value, `/${column}${number}`)}</t></is></c>`;
  });
  for (const [column, value] of values.entries()) if (value !== '' && !placed.has(String.fromCharCode(65 + column))) refuse(`运行器模板的数据行缺 ${String.fromCharCode(65 + column)} 列单元格`);
  return out;
}
const columnOrder = (a: string, b: string): number => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
function firstRowWith(row: string, cells: Record<string, string>, text: CellText): string {
  let out = row;
  for (const [column, value] of Object.entries(cells)) {
    const content = `<is><t xml:space="preserve">${text(value, `/${column}1`)}</t></is>`;
    const inlineText = new RegExp(`(<c r="${column}1"[^>]*>)<is><t[^>]*>[\\s\\S]*?</t></is>`);
    const present = new RegExp(`<c r="${column}1"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`);
    if (inlineText.test(out)) out = out.replace(inlineText, (_match, open: string) => open + content);
    else if (present.test(out)) out = out.replace(present, (_match, attributes: string) => `<c r="${column}1"${/ s="\d+"/.exec(attributes)?.[0] ?? ''} t="inlineStr">${content}</c>`);
    else {
      const later = [...out.matchAll(/<c r="([A-Z]+)1"/g)].find((match) => columnOrder(match[1], column) > 0);
      const at = later?.index ?? out.lastIndexOf('</row>');
      out = out.slice(0, at) + `<c r="${column}1" t="inlineStr">${content}</c>` + out.slice(at);
    }
  }
  return out;
}
/** The worksheet of the scripts a workbook carries: a header row, then one row of plain texts for each script. */
export interface ScriptSheet { name: string; header: readonly string[]; rows: ReadonlyArray<readonly string[]> }
export const SCRIPTS_PART = 'xl/worksheets/sheet3.xml';
export const SCRIPTS_ID = 'rIdScripts';
const SCRIPT_WIDTHS = [22, 28, 48, 110];
/** The template's own style for text of several lines (wrapped, from the top of the cell), so that a program can be read in the cell. None: the cells have no style. */
function wrappedStyle(styles: string): string {
  const formats = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? '';
  const at = [...formats.matchAll(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)].findIndex(([xf]) => /<alignment\b[^>]*\bwrapText="1"/.test(xf) && /<alignment\b[^>]*\bvertical="top"/.test(xf));
  return at < 0 ? '' : ` s="${at}"`;
}
const letter = (column: number): string => String.fromCharCode(65 + column);
export function fillTemplate(template: WorkbookTemplate, identity: Record<string, string>, rows: ReadonlyArray<ReadonlyArray<string | number>>, text: CellText, requirements?: readonly string[][], scripts?: ScriptSheet): Uint8Array {
  if (template.headerRow + rows.length > template.lastRow) refuse(`工作簿 ${rows.length} 行超出运行器模板的 ${template.lastRow} 行；把脑图拆成几份分别编译`);
  let sheet = template.sheet;
  const firstStart = sheet.indexOf('<row r="1"'), firstEnd = sheet.indexOf('</row>', firstStart) + '</row>'.length;
  sheet = sheet.slice(0, firstStart) + firstRowWith(sheet.slice(firstStart, firstEnd), identity, text) + sheet.slice(firstEnd);
  const start = sheet.indexOf(`<row r="${template.headerRow + 1}"`); if (start < 0) refuse('运行器模板表头下面没有数据行');
  let at = start, body = '';
  for (const [k, values] of rows.entries()) {
    if (!sheet.startsWith(`<row r="${template.headerRow + 1 + k}"`, at)) refuse(`运行器模板的第 ${template.headerRow + 1 + k} 行不连续`);
    const close = sheet.indexOf('</row>', at) + '</row>'.length, row = sheet.slice(at, close);
    body += values.length ? filledRow(row, values, text) : row; at = close;
  }
  const worksheet = Buffer.from(sheet.slice(0, start) + body + sheet.slice(at), 'utf8');
  const members = template.members.map(member => member.name === FORMAT.worksheet_part ? { name: member.name, bytes: worksheet } : member);
  const insert = (part: string, end: string, xml: string) => {
    const index = members.findIndex(m => m.name === part);
    const original = members[index]?.bytes.toString('utf8');
    if (!original || original.split(end).length !== 2) return refuse('运行器模板缺少唯一的 ' + part);
    members[index] = { name: part, bytes: Buffer.from(original.replace(end, () => xml + end)) };
  };
  const addSheet = (name: string, number: number, part: string, id: string, taken: string, xml: string) => {
    if (members.some(m => m.name === part) || template.relationships.some(rel => rel.id === id)) refuse(taken);
    insert('xl/workbook.xml', '</sheets>', '<sheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" name="' + text(name, '/sheets/' + number) + '" sheetId="' + number + '" state="visible" r:id="' + id + '"/>');
    insert('xl/_rels/workbook.xml.rels', '</Relationships>', '<Relationship Id="' + id + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/' + part.split('/').at(-1) + '"/>');
    insert('[Content_Types].xml', '</Types>', '<Override PartName="/' + part + '" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>');
    members.push({ name: part, bytes: Buffer.from(xml) });
  };
  const inline = (table: ReadonlyArray<readonly string[]>, at: string, style: (row: number) => string) => table.map((row, i) => '<row r="' + (i + 1) + '">' + row.map((value, j) => {
    const ref = letter(j) + (i + 1);
    return '<c r="' + ref + '"' + style(i) + ' t="inlineStr"><is><t xml:space="preserve">' + text(value, at + ref) + '</t></is></c>';
  }).join('') + '</row>').join('');
  const worksheetOf = (cols: string, body: string) => '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>' + cols + '</cols><sheetData>' + body + '</sheetData></worksheet>';
  if (requirements) addSheet('执行要求', 2, REQUIREMENTS_PART, REQUIREMENTS_ID, '运行器模板已占用执行要求工作表或关系', worksheetOf('<col min="1" max="9" width="26" customWidth="1"/>', inline(requirements, '/requirements/', () => '')));
  if (scripts) {
    const wrapped = wrappedStyle(members.find(m => m.name === 'xl/styles.xml')?.bytes.toString('utf8') ?? ''), heading = new RegExp(`<c r="A${template.headerRow}"( s="\\d+")?`).exec(template.sheet)?.[1] ?? '';
    const cols = scripts.header.map((_, j) => `<col min="${j + 1}" max="${j + 1}" width="${SCRIPT_WIDTHS[j] ?? 26}" customWidth="1"/>`).join('');
    addSheet(scripts.name, 3, SCRIPTS_PART, SCRIPTS_ID, '运行器模板已占用脚本工作表或关系', worksheetOf(cols, inline([scripts.header, ...scripts.rows], '/scripts/', row => row ? wrapped : heading)));
  }
  return zipStore(members);
}
