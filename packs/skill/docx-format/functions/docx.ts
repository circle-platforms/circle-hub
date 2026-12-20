// docx@1: bounded in-memory reading of the WordprocessingML parts that carry body text, with no workflow semantics.
// Only the package relationships, the main document part and its styles part are inflated; media and every other member
// stay compressed and unread. The body is read in document order: paragraphs, table cells, content controls and inserted
// revisions; deleted revisions, field instructions, drawings and text boxes are not text of the body.
import { crc32, inflateRawSync } from 'node:zlib';
import { ParseError, ParseForbiddenError, ParseLimitError, ParseSyntaxError } from './format.ts';
import { checkSize, effectiveLimits, type Fragment, type JsonObject, type ParsedDocument, type Parser, type ParseLimits, type ParseOptions } from './format.ts';
import { MAX_SELECTOR_LENGTH, selectorOf, trySelectorSegments } from './selectors.ts';
import { xmlParser, type XmlElement } from './xml.ts';

const KEY = 'docx@1';
/**
 * Hard container caps. Parser options may lower input size, but cannot raise these security limits. The input cap is the most a
 * skill may declare (contracts/src/pack.ts, 64 MiB), which is 85.3 MiB as Base64 in the 96 MiB of input of a parse call
 * (hub/refs/skills.ts). A package above about 48 MiB is parsed and bound but cannot be cited: the Hub's document cache counts a
 * parsed package as about four times its size against 192 MiB (hub/refs/resolve.ts, hub/refs/README.md), whatever is declared here.
 */
export const DOCX_ZIP_LIMITS = Object.freeze({ maxBytes: 64 * 1024 * 1024, maxMembers: 4096, maxPartBytes: 32 * 1024 * 1024, maxRatio: 200 });
/** Conservative full-model JSON budget, leaving room under the sandbox's 32 MiB bound-input cap. */
export const DOCX_MODEL_BYTE_LIMIT = 16 * 1024 * 1024;
const LIMITS: Readonly<ParseLimits> = { maxBytes: DOCX_ZIP_LIMITS.maxBytes, maxDepth: 256, maxNodes: 1_000_000, maxAttributes: 1024 };

const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_DOCUMENT = ['http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument', 'http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument'];
const STYLES = ['http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles', 'http://purl.oclc.org/ooxml/officeDocument/relationships/styles'];
const W = ['http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'http://purl.oclc.org/ooxml/wordprocessingml/main'];
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
// ZIP legacy filename encoding (CP437); UTF-8 filenames use general-purpose flag 11.
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

const syntax = (message: string, offset: number | null = null): never => { throw new ParseSyntaxError(KEY, message, offset); };
const forbidden = (message: string, offset: number | null = null): never => { throw new ParseForbiddenError(KEY, message, offset); };

type Member = { name: string; flags: number; method: number; crc: number; size: number; compressed: number; at: number };

/** The central directory of a ZIP package: member names to their entries. Nothing is inflated here. */
export function readDocxDirectory(input: Uint8Array): Map<string, Member> {
  if (!(input instanceof Uint8Array)) throw new TypeError('bytes must be a Uint8Array');
  if (input.length > DOCX_ZIP_LIMITS.maxBytes) throw new ParseLimitError(KEY, 'maxBytes', DOCX_ZIP_LIMITS.maxBytes, `ZIP 总字节数超过上限 ${DOCX_ZIP_LIMITS.maxBytes}`);
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); at--)
    if (bytes.readUInt32LE(at) === 0x06054b50 && at + 22 + bytes.readUInt16LE(at + 20) === bytes.length) { end = at; break; }
  if (end < 0) syntax('ZIP 结束记录缺失或字节不是 ZIP');
  if (bytes.readUInt16LE(end + 4) !== 0 || bytes.readUInt16LE(end + 6) !== 0) forbidden('不接受分卷 ZIP');
  const count = bytes.readUInt16LE(end + 10);
  const directorySize = bytes.readUInt32LE(end + 12);
  const directoryAt = bytes.readUInt32LE(end + 16);
  if (count === 0xffff || directorySize === 0xffffffff || directoryAt === 0xffffffff) forbidden('不接受 ZIP64 容器');
  if (count > DOCX_ZIP_LIMITS.maxMembers) forbidden(`ZIP 成员数超过上限 ${DOCX_ZIP_LIMITS.maxMembers}`);
  if (count === 0) syntax('ZIP 没有成员');
  if (directoryAt + directorySize > end) syntax('ZIP 中央目录位置或大小越界', end);
  const members = new Map<string, Member>();
  const folded = new Set<string>();
  let position = directoryAt;
  for (let i = 0; i < count; i++) {
    if (position + 46 > directoryAt + directorySize || bytes.readUInt32LE(position) !== 0x02014b50) syntax(`ZIP 成员 ${i + 1}：中央目录记录不完整`, position);
    const nameLength = bytes.readUInt16LE(position + 28);
    const extra = bytes.readUInt16LE(position + 30);
    const comment = bytes.readUInt16LE(position + 32);
    const next = position + 46 + nameLength + extra + comment;
    if (next > directoryAt + directorySize) syntax(`ZIP 成员 ${i + 1}：中央目录记录越界`, position);
    const flags = bytes.readUInt16LE(position + 8);
    if (flags & (1 | 0x40 | 0x2000)) forbidden('不接受加密 ZIP', position);
    const nameBytes = bytes.subarray(position + 46, position + 46 + nameLength);
    let name: string;
    try {
      name = flags & 0x800 ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(nameBytes) : [...nameBytes].map((byte) => byte < 128 ? String.fromCharCode(byte) : CP437[byte - 128]).join('');
    } catch {
      return syntax(`ZIP 成员 ${i + 1}：路径不是 UTF-8`, position);
    }
    const key = name.toLowerCase();
    if (folded.has(key)) syntax(`ZIP 成员路径重复：${name.slice(0, 200)}`, position);
    folded.add(key);
    members.set(name, { name, flags, method: bytes.readUInt16LE(position + 10), crc: bytes.readUInt32LE(position + 16), compressed: bytes.readUInt32LE(position + 20), size: bytes.readUInt32LE(position + 24), at: bytes.readUInt32LE(position + 42) });
    position = next;
  }
  return members;
}

/** One member's bytes, inflated and checked against its declared size and CRC. */
function inflateMember(input: Uint8Array, member: Member): Buffer {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const at = member.at;
  if (at + 30 > bytes.length || bytes.readUInt32LE(at) !== 0x04034b50) syntax(`ZIP 成员 ${member.name.slice(0, 200)} 的本地头签名不对`, at);
  if (bytes.readUInt16LE(at + 8) !== member.method) syntax(`ZIP 成员 ${member.name.slice(0, 200)} 的本地头与中央目录不一致`, at);
  if (member.method !== 0 && member.method !== 8) syntax('OOXML ZIP 压缩方法只支持存储和 Deflate', at);
  if (member.size > DOCX_ZIP_LIMITS.maxPartBytes) forbidden(`ZIP 部件 ${member.name.slice(0, 200)} 解压量超过上限 ${DOCX_ZIP_LIMITS.maxPartBytes}`, at);
  if (member.size > DOCX_ZIP_LIMITS.maxRatio * Math.max(1, member.compressed)) forbidden(`ZIP 部件 ${member.name.slice(0, 200)} 解压比超过上限 ${DOCX_ZIP_LIMITS.maxRatio}`, at);
  const dataAt = at + 30 + bytes.readUInt16LE(at + 26) + bytes.readUInt16LE(at + 28);
  if (dataAt + member.compressed > bytes.length) syntax(`ZIP 成员 ${member.name.slice(0, 200)} 的数据越界`, at);
  const data = bytes.subarray(dataAt, dataAt + member.compressed);
  let content: Buffer;
  if (member.method === 0) content = Buffer.from(data);
  else {
    try {
      content = inflateRawSync(data, { maxOutputLength: Math.max(1, member.size) });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ERR_BUFFER_TOO_LARGE') return syntax(`ZIP 部件 ${member.name.slice(0, 200)} 实际解压大小超过声明`, at);
      return syntax(`ZIP 部件 ${member.name.slice(0, 200)} 的 Deflate 数据损坏或不完整`, at);
    }
  }
  if (content.length !== member.size) syntax(`ZIP 部件 ${member.name.slice(0, 200)} 实际解压大小与声明不一致`, at);
  if (crc32(content) !== member.crc) syntax(`ZIP 部件 ${member.name.slice(0, 200)} 的 CRC 校验不一致`, at);
  return content;
}

type Element = { name: string; uri: string; attributes: Map<string, string>; children: Array<Element | string> };
type Scope = { parent: Scope | null; bindings: Map<string, string> };

/** A part as namespace-expanded elements; a prefix that is not declared is refused. */
function expand(root: XmlElement, part: string): Element {
  let output: Element | undefined;
  const stack: Array<{ raw: XmlElement; scope: Scope; parent: Element | null; index: number }> = [{ raw: root, scope: { parent: null, bindings: new Map([['xml', XML_NS]]) }, parent: null, index: 0 }];
  while (stack.length) {
    const { raw, scope, parent, index } = stack.pop()!;
    const own: Scope = { parent: scope, bindings: new Map() };
    for (const [name, value] of Object.entries(raw.attributes))
      if (name === 'xmlns') own.bindings.set('', value);
      else if (name.startsWith('xmlns:')) own.bindings.set(name.slice(6), value);
    const resolve = (qualified: string, attr: boolean): [string, string] => {
      const split = qualified.split(':');
      if (split.length > 2) syntax(`${part} 的 XML 名字含多个前缀分隔符`);
      const prefix = split.length === 2 ? split[0] : '';
      if (attr && !prefix) return ['', qualified];
      for (let current: Scope | null = own; current; current = current.parent)
        if (current.bindings.has(prefix)) return [current.bindings.get(prefix)!, split.at(-1)!];
      if (prefix) syntax(`${part} 使用未声明的命名空间前缀 ${prefix.slice(0, 40)}`);
      return ['', split.at(-1)!];
    };
    const [uri, name] = resolve(raw.name, false);
    const element: Element = { name, uri, attributes: new Map(), children: raw.children.map((child) => (typeof child === 'string' ? child : '')) };
    for (const [key, value] of Object.entries(raw.attributes)) {
      if (key === 'xmlns' || key.startsWith('xmlns:')) continue;
      const [attrUri, attrName] = resolve(key, true);
      element.attributes.set(`${attrUri}\0${attrName}`, value);
    }
    if (parent) parent.children[index] = element;
    else output = element;
    for (let i = raw.children.length - 1; i >= 0; i--) {
      const child = raw.children[i];
      if (typeof child !== 'string') stack.push({ raw: child, scope: own, parent: element, index: i });
    }
  }
  return output!;
}

const isW = (element: Element, name: string): boolean => element.name === name && W.includes(element.uri);
const wAttr = (element: Element, name: string): string | undefined => {
  for (const uri of W) {
    const value = element.attributes.get(`${uri}\0${name}`);
    if (value !== undefined) return value;
  }
  return undefined;
};
const elements = (element: Element): Element[] => element.children.filter((child): child is Element => typeof child !== 'string');
const child = (element: Element, name: string): Element | undefined => elements(element).find((c) => isW(c, name));

/** Resolve only a package URI relative to the source part. This function never fetches an external relationship. */
function partTarget(source: string, target: string): string | null {
  let decoded: string;
  try { decoded = decodeURIComponent(target.split('#')[0]); } catch { return null; }
  if (!decoded || /[\\:\u0000-\u001f\u007f?]/.test(decoded)) return null;
  const parts = decoded.startsWith('/') ? [] : source.split('/').slice(0, -1);
  for (const part of decoded.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') { if (!parts.length) return null; parts.pop(); } else parts.push(part);
  }
  return parts.join('/');
}

export type DocxParagraph = {
  text: string;
  /** The paragraph's style id as written, or null. */
  style: string | null;
  /** Outline level 1–9 from the paragraph or its style chain, or null for body text. */
  heading: number | null;
  /** Position inside a table (1-based table in document order, row and cell), or null outside tables. */
  table: { table: number; row: number; cell: number } | null;
};

export type DocxModel = {
  document: string;
  styles: string | null;
  paragraphs: DocxParagraph[];
  tables: number;
};

function jsonStringBytes(text: string): number {
  let size = 2;
  for (const char of text) {
    const cp = char.codePointAt(0)!;
    if (cp === 34 || cp === 92 || cp < 32) size += cp === 8 || cp === 9 || cp === 10 || cp === 12 || cp === 13 || cp === 34 || cp === 92 ? 2 : 6;
    else size += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp <= 0xffff ? 3 : 4;
  }
  return size;
}

function parse(bytes: Uint8Array, options: ParseOptions = {}): ParsedDocument<DocxModel> {
  const limits = effectiveLimits(LIMITS, options);
  checkSize(KEY, bytes, limits);
  const directory = readDocxDirectory(bytes);
  const byFolded = new Map([...directory.values()].map((member) => [member.name.toLowerCase(), member]));
  let nodes = 0;
  const part = (name: string): Element | null => {
    const member = byFolded.get(name.toLowerCase());
    if (!member) return null;
    const source = inflateMember(bytes, member);
    try {
      const xml = xmlParser.parse(source, { maxBytes: DOCX_ZIP_LIMITS.maxPartBytes, maxDepth: limits.maxDepth, maxNodes: Math.max(1, limits.maxNodes - nodes), maxAttributes: limits.maxAttributes, maxSelectorChars: limits.maxSelectorChars });
      nodes += (xml.summary() as { elements?: number }).elements ?? 0;
      return expand(xml.model.root, member.name);
    } catch (error) {
      if (error instanceof ParseLimitError) throw new ParseLimitError(KEY, error.limit, error.max, `${member.name.slice(0, 200)}：${error.message}`);
      if (error instanceof ParseError && error.parser !== KEY) return syntax(`${member.name.slice(0, 200)} 的 XML 无法解析：${error.message}`);
      throw error;
    }
  };
  const relationships = (source: string): Array<{ type: string; target: string; external: boolean }> => {
    const slash = source.lastIndexOf('/');
    const rels = part(source === '' ? '_rels/.rels' : `${source.slice(0, slash + 1)}_rels/${source.slice(slash + 1)}.rels`);
    if (!rels) return [];
    if (rels.name !== 'Relationships' || rels.uri !== PACKAGE_REL) syntax('DOCX 关系部件无效');
    return elements(rels).filter((r) => r.name === 'Relationship' && r.uri === PACKAGE_REL).map((r) => ({
      type: r.attributes.get('\0Type') ?? '',
      target: r.attributes.get('\0Target') ?? '',
      external: r.attributes.get('\0TargetMode') === 'External',
    }));
  };
  const main = relationships('').find((r) => OFFICE_DOCUMENT.includes(r.type) && !r.external);
  const documentName = main ? partTarget('', main.target) : null;
  if (!documentName) return syntax('DOCX 缺少主文档关系（_rels/.rels 里的 officeDocument）');
  const document = part(documentName);
  if (!document) return syntax(`DOCX 主文档部件 ${documentName.slice(0, 200)} 不存在`);
  if (!isW(document, 'document')) syntax('DOCX 主文档的根元素不是 WordprocessingML document');
  const body = child(document, 'body');
  if (!body) return syntax('DOCX 主文档缺少 body');

  const stylesRel = relationships(documentName).find((r) => STYLES.includes(r.type) && !r.external);
  const stylesName = stylesRel ? partTarget(documentName, stylesRel.target) : null;
  const styles = stylesName ? part(stylesName) : null;
  const styleLevel = new Map<string, { level: number | null; basedOn: string | null }>();
  if (styles && isW(styles, 'styles'))
    for (const style of elements(styles).filter((e) => isW(e, 'style') && wAttr(e, 'type') === 'paragraph')) {
      const id = wAttr(style, 'styleId');
      if (id === undefined) continue;
      const outline = child(child(style, 'pPr') ?? style, 'outlineLvl');
      const named = /^heading ([1-9])$/i.exec(wAttr(child(style, 'name') ?? style, 'val') ?? '');
      const raw = outline ? Number(wAttr(outline, 'val')) : named ? Number(named[1]) - 1 : NaN;
      styleLevel.set(id, { level: Number.isInteger(raw) && raw >= 0 && raw <= 8 ? raw + 1 : null, basedOn: wAttr(child(style, 'basedOn') ?? style, 'val') ?? null });
    }
  const levelOfStyle = (id: string | null): number | null => {
    for (let depth = 0, current = id; current !== null && depth < 32; depth++) {
      const entry = styleLevel.get(current);
      if (!entry) return null;
      if (entry.level !== null) return entry.level;
      current = entry.basedOn;
    }
    return null;
  };

  let modelBytes = 256;
  const charge = (size: number): void => {
    modelBytes += size;
    if (modelBytes > DOCX_MODEL_BYTE_LIMIT) forbidden(`DOCX 序列化模型（段落文本与结构）的 JSON 字节预算超过上限 ${DOCX_MODEL_BYTE_LIMIT}；请拆分文档后重读`);
  };
  const paragraphs: DocxParagraph[] = [];
  let tables = 0;
  const runText = (element: Element, out: string[], depth: number): void => {
    if (depth > limits.maxDepth) throw new ParseLimitError(KEY, 'maxDepth', limits.maxDepth, `嵌套层数超过上限 ${limits.maxDepth}`);
    for (const node of element.children) {
      if (typeof node === 'string') continue;
      if (!W.includes(node.uri)) continue;
      switch (node.name) {
        case 't': out.push(node.children.filter((c): c is string => typeof c === 'string').join('')); break;
        case 'tab': case 'ptab': out.push('\t'); break;
        case 'br': case 'cr': out.push('\n'); break;
        case 'noBreakHyphen': out.push('\u2011'); break;
        case 'r': case 'hyperlink': case 'ins': case 'moveTo': case 'smartTag': case 'fldSimple': case 'customXml': case 'sdt': case 'sdtContent': case 'dir': case 'bdo':
          runText(node, out, depth + 1); break;
        default: break;
      }
    }
  };
  const paragraph = (p: Element, table: DocxParagraph['table']): void => {
    const out: string[] = [];
    runText(p, out, 0);
    const text = out.join('');
    if (text.trim() === '') return;
    const pPr = child(p, 'pPr');
    const style = pPr ? wAttr(child(pPr, 'pStyle') ?? pPr, 'val') ?? null : null;
    const own = pPr ? child(pPr, 'outlineLvl') : undefined;
    const raw = own ? Number(wAttr(own, 'val')) : NaN;
    const heading = own ? (Number.isInteger(raw) && raw >= 0 && raw <= 8 ? raw + 1 : null) : levelOfStyle(style);
    const row: DocxParagraph = { text, style, heading, table };
    charge(jsonStringBytes(text) + (style === null ? 0 : jsonStringBytes(style)) + 64);
    paragraphs.push(row);
  };
  const blocks = (container: Element, table: DocxParagraph['table'], depth: number): void => {
    if (depth > limits.maxDepth) throw new ParseLimitError(KEY, 'maxDepth', limits.maxDepth, `嵌套层数超过上限 ${limits.maxDepth}`);
    for (const node of elements(container)) {
      if (!W.includes(node.uri)) continue;
      if (node.name === 'p') paragraph(node, table);
      else if (node.name === 'tbl') {
        const number = ++tables;
        elements(node).filter((r) => isW(r, 'tr')).forEach((tr, r) => {
          elements(tr).filter((c) => isW(c, 'tc')).forEach((tc, c) => blocks(tc, { table: number, row: r + 1, cell: c + 1 }, depth + 1));
        });
      } else if (node.name === 'sdt') {
        const content = child(node, 'sdtContent');
        if (content) blocks(content, table, depth + 1);
      } else if (node.name === 'customXml' || node.name === 'ins' || node.name === 'moveTo') blocks(node, table, depth + 1);
    }
  };
  blocks(body, null, 0);
  if (paragraphs.length > limits.maxNodes) throw new ParseLimitError(KEY, 'maxNodes', limits.maxNodes, `段落数超过上限 ${limits.maxNodes}`);

  const model: DocxModel = { document: documentName, styles: styles ? stylesName : null, paragraphs, tables };
  const selectors = paragraphs.map((_, i) => selectorOf(['p', String(i + 1)]));
  if (selectors.some((s) => s.length > MAX_SELECTOR_LENGTH)) syntax('DOCX 段落定位超过长度上限');
  return {
    parser: KEY,
    model,
    locate(selector: string): Fragment | null {
      const segments = trySelectorSegments(selector);
      // `doc` is located on demand and never listed, so the eager fragments and quotation units hold each paragraph once.
      if (segments && segments.length === 1 && segments[0] === 'doc') return { selector: 'doc', text: paragraphs.map((row) => row.text).join('\n'), byteRange: null, data: { paragraphs: paragraphs.length } };
      if (!segments || segments.length !== 2 || segments[0] !== 'p' || !/^[1-9][0-9]{0,8}$/.test(segments[1])) return null;
      const row = paragraphs[Number(segments[1]) - 1];
      if (!row) return null;
      const data: JsonObject = { style: row.style, heading: row.heading, table: row.table };
      return { selector: selectors[Number(segments[1]) - 1], text: row.text, byteRange: null, data };
    },
    listSelectors(prefix = '', listOptions = {}): string[] {
      const found = selectors.filter((s) => s.startsWith(prefix));
      return listOptions.limit === undefined ? found : found.slice(0, listOptions.limit);
    },
    summary(): JsonObject {
      return { paragraphs: paragraphs.length, headings: paragraphs.filter((p) => p.heading !== null).length, tables, styles: styles !== null };
    },
  };
}

export const docxParser: Parser<DocxModel> = {
  id: 'docx',
  version: 1,
  mediaTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.ms-word.document.macroenabled.12'],
  limits: LIMITS,
  parse,
};
