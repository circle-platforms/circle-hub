import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { kityminderParser, type KityMinderModel } from './kityminder.ts';
import { MindmapCallError, normalizeMindmap } from './call-error.ts';
import {
  readMindmapCases,
  type CaseRule,
  type ReadMindmapReport,
} from './modules/case-structure/index.ts';

export type MindmapSourceFormat = 'kityminder' | 'xmind' | 'markdown';
export type MindmapFormatOption = 'auto' | MindmapSourceFormat;

export interface MindmapClues {
  defects: string[];
  stories: string[];
  products: string[];
  commands: string[];
}

export interface PlatformEnrichmentClues extends MindmapClues {
  manuals_checked: string[];
}

export interface ReadMindmapDocumentResult extends Omit<ReadMindmapReport, 'structure'> {
  source_format: MindmapSourceFormat;
  platform_enrichment: PlatformEnrichmentClues;
  normalization: {
    before_sha256: string;
    after_sha256: string;
    transformations: string[];
  };
  normalized_bytes: Uint8Array;
}

export const MAX_XMIND_ZIP_BYTES = 16 * 1024 * 1024;
export const MAX_XMIND_ENTRIES = 512;
export const MAX_XMIND_ENTRY_BYTES = 16 * 1024 * 1024;
export const MAX_XMIND_TOTAL_BYTES = 32 * 1024 * 1024;
export const MAX_MARKDOWN_BYTES = 16 * 1024 * 1024;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const sha256Hex = (value: Uint8Array | string): string =>
  createHash('sha256').update(value).digest('hex');

function assertSafeArchivePath(entryName: string): void {
  if (
    entryName.length === 0 ||
    entryName.includes('\u0000') ||
    entryName.startsWith('/') ||
    entryName.includes('\\') ||
    /^[A-Za-z]:/.test(entryName)
  ) {
    throw new MindmapCallError(
      'invalid_parameters',
      `XMind 压缩包包含非法路径条目（${entryName.slice(0, 80)}）`,
      '请用标准 XMind 重新导出完整 .xmind 文件后重试',
    );
  }
  for (const segment of entryName.split('/')) {
    if (segment === '..' || segment === '.') {
      throw new MindmapCallError(
        'invalid_parameters',
        `XMind 压缩包包含不安全的相对路径条目（${entryName.slice(0, 80)}）`,
        '请用标准 XMind 重新导出完整 .xmind 文件后重试',
      );
    }
  }
}

function isZipSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  // Standard local file header (PK\x03\x04) or empty archive end (PK\x05\x06).
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}

interface RawTopicNode {
  data: Record<string, unknown>;
  children: RawTopicNode[];
}

function parseDirectivesFromText(
  labels: readonly string[],
  noteText: string,
  targetData: Record<string, unknown>,
): string[] {
  const cleanTags: string[] = [];
  const applyKv = (rawKey: string, rawVal: string): boolean => {
    const key = rawKey.trim().toLowerCase();
    const val = rawVal.trim();
    if (!val) return false;
    if (key === 'autoid' && targetData.autoid === undefined) {
      targetData.autoid = val;
      return true;
    }
    if (key === 'auto' && targetData.auto === undefined) {
      targetData.auto = val;
      return true;
    }
    if (key === 'compile_role' && targetData.compile_role === undefined) {
      targetData.compile_role = val;
      return true;
    }
    if (key === 'compile_layout' && targetData.compile_layout === undefined) {
      targetData.compile_layout = val;
      return true;
    }
    if (key === 'step_ref' && targetData.step_ref === undefined) {
      targetData.step_ref = val;
      return true;
    }
    if (key === 'priority' && targetData.priority === undefined) {
      const parsed = Number(val);
      targetData.priority = Number.isInteger(parsed) ? parsed : val;
      return true;
    }
    if (key === 'negative' && targetData.negative === undefined) {
      targetData.negative = val.toLowerCase() === 'true' || val === '1';
      return true;
    }
    return false;
  };

  for (const label of labels) {
    const trimmed = label.trim();
    if (!trimmed) continue;
    const match = /^(autoid|auto|compile_role|compile_layout|step_ref|priority|negative)\s*[:=]\s*(.+)$/i.exec(trimmed);
    if (match && applyKv(match[1]!, match[2]!)) continue;
    if (trimmed === '@negative' || trimmed === 'negative') {
      if (targetData.negative === undefined) targetData.negative = true;
      continue;
    }
    cleanTags.push(trimmed);
  }

  for (const line of noteText.split(/\r?\n/)) {
    const match = /^(?:@|\[\s*)?(autoid|auto|compile_role|compile_layout|step_ref|priority|negative)\s*[:=]\s*([^\]]+?)\s*\]?$/i.exec(
      line.trim(),
    );
    if (match) applyKv(match[1]!, match[2]!);
  }

  return cleanTags;
}

function markerPriority(markerIds: readonly string[]): number | undefined {
  for (const markerId of markerIds) {
    const m = /(?:^|[-_])priority[-_]?([1-9])$/i.exec(markerId.trim());
    if (m) return Number(m[1]);
  }
  return undefined;
}

function convertZenTopic(raw: unknown): RawTopicNode {
  if (!isRecord(raw)) {
    throw new MindmapCallError('invalid_parameters', 'XMind content.json 的主题节点不是对象', '请用 XMind 重新导出后重试');
  }
  const data: Record<string, unknown> = {};
  if (typeof raw.id === 'string' && raw.id.length > 0) data.id = raw.id;
  if (typeof raw.title === 'string') data.text = raw.title;
  else if (typeof raw.title === 'number' || typeof raw.title === 'boolean') data.text = String(raw.title);
  else data.text = '';

  let noteText = '';
  if (isRecord(raw.notes)) {
    if (isRecord(raw.notes.plain) && typeof raw.notes.plain.content === 'string') {
      noteText = raw.notes.plain.content;
    } else if (typeof raw.notes.plain === 'string') {
      noteText = raw.notes.plain;
    }
    if (noteText.length > 0) data.note = noteText;
  }

  const rawLabels = Array.isArray(raw.labels)
    ? raw.labels.filter((item): item is string => typeof item === 'string')
    : [];
  const markerIds = Array.isArray(raw.markers)
    ? raw.markers
        .filter(isRecord)
        .map((m) => (typeof m.markerId === 'string' ? m.markerId : typeof m.id === 'string' ? m.id : ''))
        .filter((id) => id.length > 0)
    : [];
  const prio = markerPriority(markerIds);
  if (prio !== undefined) data.priority = prio;

  if (isRecord(raw.data)) {
    for (const [k, v] of Object.entries(raw.data)) {
      if (!Object.hasOwn(data, k)) data[k] = v;
    }
  }

  const tags = parseDirectivesFromText(rawLabels, noteText, data);
  if (tags.length > 0 && !Array.isArray(data.resource)) data.resource = tags;

  const children: RawTopicNode[] = [];
  if (isRecord(raw.children)) {
    for (const group of ['attached', 'detached']) {
      const list = raw.children[group];
      if (Array.isArray(list)) {
        for (const child of list) children.push(convertZenTopic(child));
      }
    }
  } else if (Array.isArray(raw.children)) {
    for (const child of raw.children) children.push(convertZenTopic(child));
  }

  return { data, children };
}

interface XmlTopicFrame {
  id: string | null;
  title: string;
  note: string;
  labels: string[];
  markers: string[];
  children: XmlTopicFrame[];
}

function xmlFrameToRaw(frame: XmlTopicFrame): RawTopicNode {
  const data: Record<string, unknown> = {
    ...(frame.id ? { id: frame.id } : {}),
    text: frame.title,
  };
  if (frame.note.length > 0) data.note = frame.note;
  const prio = markerPriority(frame.markers);
  if (prio !== undefined) data.priority = prio;
  const tags = parseDirectivesFromText(frame.labels, frame.note, data);
  if (tags.length > 0) data.resource = tags;
  return { data, children: frame.children.map(xmlFrameToRaw) };
}

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_m, ref: string) => {
    if (ref === 'amp') return '&';
    if (ref === 'lt') return '<';
    if (ref === 'gt') return '>';
    if (ref === 'quot') return '"';
    if (ref === 'apos') return "'";
    const code = ref.startsWith('#x') ? Number.parseInt(ref.slice(2), 16) : Number.parseInt(ref.slice(1), 10);
    return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

function parseXmlAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (let m = attrRe.exec(raw); m !== null; m = attrRe.exec(raw)) {
    attrs[m[1]!] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

function walkXml(
  xml: string,
  handlers: {
    onOpenTag: (name: string, attributes: Record<string, string>) => void;
    onText: (text: string) => void;
    onCloseTag: (name: string) => void;
  },
): void {
  const stack: string[] = [];
  let pos = xml.startsWith('\ufeff') ? 1 : 0;
  const len = xml.length;
  while (pos < len) {
    const lt = xml.indexOf('<', pos);
    if (lt < 0) {
      if (pos < len) handlers.onText(decodeXmlEntities(xml.slice(pos)));
      break;
    }
    if (lt > pos) handlers.onText(decodeXmlEntities(xml.slice(pos, lt)));
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      if (end < 0) throw new Error('未闭合的 XML 注释');
      pos = end + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      if (end < 0) throw new Error('未闭合的 CDATA 段');
      handlers.onText(xml.slice(lt + 9, end));
      pos = end + 3;
      continue;
    }
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2);
      if (end < 0) throw new Error('未闭合的 XML 处理指令');
      pos = end + 2;
      continue;
    }
    if (xml.startsWith('<!', lt)) {
      const end = xml.indexOf('>', lt + 2);
      if (end < 0) throw new Error('未闭合的 XML 声明');
      pos = end + 1;
      continue;
    }
    const gt = xml.indexOf('>', lt + 1);
    if (gt < 0) throw new Error('标签缺少 >');
    const inner = xml.slice(lt + 1, gt).trim();
    pos = gt + 1;
    if (!inner) throw new Error('空 XML 标签');
    if (inner.startsWith('/')) {
      const closeName = inner.slice(1).trim();
      const expected = stack.pop();
      if (expected !== closeName) throw new Error(`关闭标签 </${closeName}> 与 <${expected ?? '无'}> 不匹配`);
      handlers.onCloseTag(closeName);
      continue;
    }
    const selfClosing = inner.endsWith('/');
    const body = selfClosing ? inner.slice(0, -1).trim() : inner;
    const spaceAt = body.search(/\s/);
    const openName = spaceAt < 0 ? body : body.slice(0, spaceAt);
    if (!openName || !/^[A-Za-z_][\w:.-]*$/.test(openName)) throw new Error(`无效 XML 标签名：${openName}`);
    const attrs = spaceAt < 0 ? {} : parseXmlAttributes(body.slice(spaceAt + 1));
    handlers.onOpenTag(openName, attrs);
    if (selfClosing) handlers.onCloseTag(openName);
    else stack.push(openName);
  }
  if (stack.length > 0) throw new Error(`未闭合的 XML 标签：${stack.join(', ')}`);
}

function parseLegacyContentXml(xmlText: string): Array<{ id: string | null; title: string; rootTopic: RawTopicNode }> {
  const sheets: Array<{ id: string | null; title: string; rootTopic: XmlTopicFrame | null }> = [];
  let currentSheet: { id: string | null; title: string; rootTopic: XmlTopicFrame | null } | null = null;
  const topicStack: XmlTopicFrame[] = [];
  let inSheetTitle = false;
  let inTopicTitle = false;
  let inNotePlain = false;
  let inLabel = false;
  let titleBuf = '';
  let noteBuf = '';
  let labelBuf = '';

  try {
    walkXml(xmlText, {
      onOpenTag(rawName, attributes) {
        const name = rawName.split(':').pop() ?? rawName;
        if (name === 'sheet') {
          currentSheet = { id: typeof attributes.id === 'string' ? attributes.id : null, title: '', rootTopic: null };
          return;
        }
        if (name === 'topic' && currentSheet) {
          const frame: XmlTopicFrame = {
            id: typeof attributes.id === 'string' && attributes.id.length > 0 ? attributes.id : null,
            title: '',
            note: '',
            labels: [],
            markers: [],
            children: [],
          };
          if (topicStack.length === 0) {
            if (!currentSheet.rootTopic) currentSheet.rootTopic = frame;
          } else {
            topicStack[topicStack.length - 1]!.children.push(frame);
          }
          topicStack.push(frame);
          return;
        }
        if (name === 'title') {
          titleBuf = '';
          if (topicStack.length > 0) inTopicTitle = true;
          else if (currentSheet) inSheetTitle = true;
          return;
        }
        if (name === 'plain' && topicStack.length > 0) {
          inNotePlain = true;
          noteBuf = '';
          return;
        }
        if (name === 'label' && topicStack.length > 0) {
          inLabel = true;
          labelBuf = '';
          return;
        }
        if (name === 'marker-ref' && topicStack.length > 0) {
          const markerId = attributes['marker-id'];
          if (typeof markerId === 'string' && markerId.length > 0) {
            topicStack[topicStack.length - 1]!.markers.push(markerId);
          }
        }
      },
      onText(text) {
        if (inTopicTitle || inSheetTitle) titleBuf += text;
        if (inNotePlain) noteBuf += text;
        if (inLabel) labelBuf += text;
      },
      onCloseTag(rawName) {
        const name = rawName.split(':').pop() ?? rawName;
        if (name === 'title') {
          if (inTopicTitle && topicStack.length > 0) {
            topicStack[topicStack.length - 1]!.title = titleBuf.trim();
            inTopicTitle = false;
          } else if (inSheetTitle && currentSheet) {
            currentSheet.title = titleBuf.trim();
            inSheetTitle = false;
          }
          titleBuf = '';
          return;
        }
        if (name === 'plain' && inNotePlain && topicStack.length > 0) {
          topicStack[topicStack.length - 1]!.note = noteBuf.trim();
          inNotePlain = false;
          noteBuf = '';
          return;
        }
        if (name === 'label' && inLabel && topicStack.length > 0) {
          const cleaned = labelBuf.trim();
          if (cleaned.length > 0) topicStack[topicStack.length - 1]!.labels.push(cleaned);
          inLabel = false;
          labelBuf = '';
          return;
        }
        if (name === 'topic' && topicStack.length > 0) {
          topicStack.pop();
          return;
        }
        if (name === 'sheet' && currentSheet) {
          sheets.push(currentSheet);
          currentSheet = null;
        }
      },
    });
  } catch (err) {
    throw new MindmapCallError(
      'invalid_parameters',
      `XMind content.xml XML 解析失败：${err instanceof Error ? err.message : String(err)}`,
      '请检查并从 XMind 重新导出有效文件后重试',
    );
  }
  const valid = sheets.filter((s): s is { id: string | null; title: string; rootTopic: XmlTopicFrame } => s.rootTopic !== null);
  if (valid.length === 0) {
    throw new MindmapCallError('invalid_parameters', 'XMind content.xml 缺少 sheet/topic 根节点', '请用 XMind 重新导出完整文件后重试');
  }
  return valid.map((sheet) => ({
    id: sheet.id,
    title: sheet.title || sheet.rootTopic.title,
    rootTopic: xmlFrameToRaw(sheet.rootTopic),
  }));
}

function buildModelFromSheets(
  sheets: Array<{ id: string | null; title: string; rootTopic: RawTopicNode }>,
): { kityminderBytes: Uint8Array; model: KityMinderModel; sheetTitles: string[] } {
  const sheetTitles = sheets.map((s) => s.title).filter((t) => t.length > 0);
  let root: RawTopicNode;
  if (sheets.length === 1) {
    root = sheets[0]!.rootTopic;
  } else {
    const primary = sheets[0]!;
    root = {
      data: {
        ...(primary.id ? { id: primary.id } : primary.rootTopic.data.id ? { id: primary.rootTopic.data.id } : {}),
        text: primary.title || String(primary.rootTopic.data.text ?? 'XMind 工作簿'),
      },
      children: sheets.map((sheet) => ({
        data: {
          ...sheet.rootTopic.data,
          ...(sheet.title && sheet.title !== String(sheet.rootTopic.data.text ?? '') ? { note: sheet.title } : {}),
        },
        children: sheet.rootTopic.children,
      })),
    };
  }
  const kityminderDoc = { root, template: 'default', source_format: 'xmind', sheets: sheetTitles };
  const kityminderBytes = Buffer.from(JSON.stringify(kityminderDoc), 'utf8');
  const parsed = kityminderParser.parse(kityminderBytes);
  return { kityminderBytes, model: parsed.model, sheetTitles };
}

function extractSafeZipTargets(
  bytes: Uint8Array,
  limits: { maxEntries: number; maxEntryBytes: number; maxTotalBytes: number },
  wantedNames: ReadonlySet<string>,
): Record<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minPos = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const commentLen = view.getUint16(i + 20, true);
      if (i + 22 + commentLen === bytes.byteLength) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    throw new MindmapCallError(
      'invalid_parameters',
      'XMind 压缩包缺少 ZIP 中央目录结束标记',
      '请用 XMind 重新导出完整 .xmind 文件后重试',
    );
  }
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset === 0xffffffff || cdSize === 0xffffffff || cdOffset + cdSize > eocdOffset) {
    throw new MindmapCallError(
      'invalid_parameters',
      'XMind ZIP 中央目录偏移无效或暂不支持 ZIP64 超大归档',
      '请拆分脑图后提供标准 .xmind 文件',
    );
  }

  let cursor = cdOffset;
  let entryCount = 0;
  let declaredTotal = 0;
  let actualTotal = 0;
  const out: Record<string, Uint8Array> = {};
  const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

  while (cursor < cdOffset + cdSize) {
    if (cursor + 46 > cdOffset + cdSize || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new MindmapCallError(
        'invalid_parameters',
        'XMind ZIP 中央目录条目损坏',
        '请用 XMind 重新导出完整 .xmind 文件后重试',
      );
    }
    entryCount += 1;
    if (entryCount > limits.maxEntries) {
      throw new MindmapCallError(
        'invalid_parameters',
        `XMind 压缩包内文件条目数超过 ${limits.maxEntries} 上限`,
        '请提供正常结构的单份 .xmind 脑图文件',
      );
    }
    const method = view.getUint16(cursor + 10, true);
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd + extraLen + commentLen > cdOffset + cdSize) {
      throw new MindmapCallError('invalid_parameters', 'XMind ZIP 目录长度越界', '请重新导出完整 .xmind 文件');
    }
    let name: string;
    try {
      name = utf8Decoder.decode(bytes.subarray(cursor + 46, nameEnd));
    } catch {
      throw new MindmapCallError('invalid_parameters', 'XMind ZIP 文件名不是有效 UTF-8', '请重新导出完整 .xmind 文件');
    }
    cursor = nameEnd + extraLen + commentLen;
    assertSafeArchivePath(name);

    if (uncompSize > limits.maxEntryBytes) {
      throw new MindmapCallError(
        'invalid_parameters',
        `XMind 内部文件 ${name} 解压体积超过安全上限`,
        '请精简大附件后重新导出 .xmind 文件',
      );
    }
    declaredTotal += uncompSize;
    if (declaredTotal > limits.maxTotalBytes) {
      throw new MindmapCallError(
        'invalid_parameters',
        'XMind 压缩包解压总体积超过安全上限（拒绝异常压缩比或过大文件）',
        '请拆分大型脑图文件后重试',
      );
    }
    if (!wantedNames.has(name)) continue;

    if (localOffset + 30 > cdOffset || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new MindmapCallError('invalid_parameters', `XMind 内部文件 ${name} 本地头损坏`, '请重新导出 .xmind 后重试');
    }
    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    if (dataStart + compSize > cdOffset) {
      throw new MindmapCallError('invalid_parameters', `XMind 内部文件 ${name} 数据越界`, '请重新导出 .xmind 后重试');
    }
    const compressed = bytes.subarray(dataStart, dataStart + compSize);
    let content: Uint8Array;
    if (method === 0) {
      content = new Uint8Array(compressed);
    } else if (method === 8) {
      try {
        content = new Uint8Array(inflateRawSync(compressed, { maxOutputLength: limits.maxEntryBytes }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('buffer') || msg.includes('maxOutputLength') || (err as NodeJS.ErrnoException)?.code === 'ERR_BUFFER_TOO_LARGE') {
          throw new MindmapCallError(
            'invalid_parameters',
            `XMind 内部文件 ${name} 解压体积超过安全上限`,
            '请精简大附件后重新导出 .xmind 文件',
          );
        }
        throw new MindmapCallError('invalid_parameters', `XMind 内部文件 ${name} Deflate 解压失败`, '请重新导出完整 .xmind 文件');
      }
    } else {
      throw new MindmapCallError('invalid_parameters', `XMind 内部文件 ${name} 使用了不支持的压缩方式 (${method})`, '请使用标准 ZIP 压缩导出 .xmind');
    }
    if (content.byteLength > limits.maxEntryBytes) {
      throw new MindmapCallError('invalid_parameters', `XMind 内部文件 ${name} 解压体积超过安全上限`, '请精简大附件后重新导出 .xmind');
    }
    actualTotal += content.byteLength;
    if (actualTotal > limits.maxTotalBytes) {
      throw new MindmapCallError(
        'invalid_parameters',
        'XMind 压缩包解压总体积超过安全上限（拒绝异常压缩比或过大文件）',
        '请拆分大型脑图文件后重试',
      );
    }
    out[name] = content;
  }
  return out;
}

export function parseXmindBytes(
  bytes: Uint8Array,
  options: { maxZipBytes?: number; maxEntries?: number; maxEntryBytes?: number; maxTotalBytes?: number } = {},
): {
  model: KityMinderModel;
  raw_sha256: string;
  kityminder_bytes: Uint8Array;
  kityminder_sha256: string;
  sheets: string[];
} {
  const maxZipBytes = options.maxZipBytes ?? MAX_XMIND_ZIP_BYTES;
  const maxEntries = options.maxEntries ?? MAX_XMIND_ENTRIES;
  const maxEntryBytes = options.maxEntryBytes ?? MAX_XMIND_ENTRY_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? MAX_XMIND_TOTAL_BYTES;

  if (bytes.byteLength > maxZipBytes) {
    throw new MindmapCallError(
      'invalid_parameters',
      `XMind 文件大小超过 ${Math.floor(maxZipBytes / (1024 * 1024))} MiB 上限`,
      '请精简或拆分脑图后提供上限以内的 .xmind 文件',
    );
  }
  if (!isZipSignature(bytes)) {
    throw new MindmapCallError(
      'invalid_parameters',
      '输入字节不是有效的 .xmind ZIP 压缩文件头',
      '请确认文件未损坏，或使用 XMind 重新导出 .xmind 后重试',
    );
  }

  const files = extractSafeZipTargets(
    bytes,
    { maxEntries, maxEntryBytes, maxTotalBytes },
    new Set(['content.json', 'content.xml', 'metadata.json']),
  );

  const contentJsonBytes = files['content.json'];
  const contentXmlBytes = files['content.xml'];
  let sheets: Array<{ id: string | null; title: string; rootTopic: RawTopicNode }>;

  if (contentJsonBytes !== undefined) {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(contentJsonBytes);
    } catch {
      throw new MindmapCallError('invalid_parameters', 'XMind content.json 不是有效 UTF-8 文本', '请重新导出 .xmind 后重试');
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      throw new MindmapCallError('invalid_parameters', 'XMind content.json 不是有效 JSON', '请重新导出 .xmind 后重试');
    }
    const rawSheets = Array.isArray(parsedJson) ? parsedJson : isRecord(parsedJson) && isRecord(parsedJson.rootTopic) ? [parsedJson] : null;
    if (!rawSheets || rawSheets.length === 0) {
      throw new MindmapCallError('invalid_parameters', 'XMind content.json 缺少画布数组或 rootTopic', '请用 XMind 重新导出有效文件后重试');
    }
    sheets = rawSheets.map((sheet, index) => {
      if (!isRecord(sheet) || !isRecord(sheet.rootTopic)) {
        throw new MindmapCallError('invalid_parameters', `XMind 第 ${index + 1} 张画布缺少 rootTopic`, '请核对 XMind 文件结构后重试');
      }
      const converted = convertZenTopic(sheet.rootTopic);
      return {
        id: typeof sheet.id === 'string' && sheet.id.length > 0 ? sheet.id : null,
        title: typeof sheet.title === 'string' && sheet.title.length > 0 ? sheet.title : String(converted.data.text ?? ''),
        rootTopic: converted,
      };
    });
  } else if (contentXmlBytes !== undefined) {
    let xmlText: string;
    try {
      xmlText = new TextDecoder('utf-8', { fatal: true }).decode(contentXmlBytes);
    } catch {
      throw new MindmapCallError('invalid_parameters', 'XMind content.xml 不是有效 UTF-8 文本', '请重新导出 .xmind 后重试');
    }
    sheets = parseLegacyContentXml(xmlText);
  } else {
    throw new MindmapCallError(
      'invalid_parameters',
      'XMind 压缩包缺少 content.json 或 content.xml',
      '请确认文件为 XMind Zen 或 XMind 8 导出的完整 .xmind 文件后重试',
    );
  }

  const built = buildModelFromSheets(sheets);
  return {
    model: built.model,
    raw_sha256: sha256Hex(bytes),
    kityminder_bytes: built.kityminderBytes,
    kityminder_sha256: sha256Hex(built.kityminderBytes),
    sheets: built.sheetTitles,
  };
}

function parseMarkdownNodeMetadata(rawLineText: string): { text: string; data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  const attrSuffix = /\s+\{([^}]{1,400})\}\s*$/.exec(rawLineText);
  let title = rawLineText;
  if (attrSuffix) {
    title = rawLineText.slice(0, attrSuffix.index).trimEnd();
    const parts = attrSuffix[1]!.match(/(?:#[A-Za-z0-9_.-]+|[a-zA-Z_][a-zA-Z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]+))/g) ?? [];
    for (const part of parts) {
      if (part.startsWith('#')) {
        data.id = part.slice(1);
        continue;
      }
      const eq = part.indexOf('=');
      if (eq <= 0) continue;
      const key = part.slice(0, eq).toLowerCase();
      let val = part.slice(eq + 1);
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key === 'tags') {
        data.resource = val.split(',').map((s) => s.trim()).filter(Boolean);
      } else if (key === 'priority') {
        const n = Number(val);
        data.priority = Number.isInteger(n) ? n : val;
      } else if (key === 'negative') {
        data.negative = val.toLowerCase() === 'true' || val === '1';
      } else if (['id', 'autoid', 'auto', 'compile_role', 'compile_layout', 'step_ref'].includes(key)) {
        data[key] = val;
      }
    }
  }
  data.text = title.trim();
  return { text: title.trim(), data };
}

export function parseMarkdownMindmap(
  bytes: Uint8Array,
  maxBytes = MAX_MARKDOWN_BYTES,
): {
  model: KityMinderModel;
  raw_sha256: string;
  kityminder_bytes: Uint8Array;
  kityminder_sha256: string;
} {
  if (bytes.byteLength > maxBytes) {
    throw new MindmapCallError(
      'invalid_parameters',
      `Markdown 脑图文件超过 ${Math.floor(maxBytes / (1024 * 1024))} MiB 上限`,
      '请提供上限以内的 Markdown 脑图文件后重试',
    );
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new MindmapCallError('invalid_parameters', 'Markdown 脑图不是完整 UTF-8 文本', '请转为 UTF-8 后重试');
  }
  const lines = text.split(/\r?\n/);
  const items: Array<{ level: number; node: RawTopicNode }> = [];
  let maxHeading = 0;

  for (const raw of lines) {
    if (!raw.trim()) continue;
    const h = /^(#{1,6})\s+(.+)$/.exec(raw);
    if (h) {
      const level = h[1]!.length;
      if (level > maxHeading) maxHeading = level;
      const parsed = parseMarkdownNodeMetadata(h[2]!);
      if (parsed.text) items.push({ level, node: { data: parsed.data, children: [] } });
      continue;
    }
    const b = /^([ \t]*)(?:[-*+]|\d+\.)\s+(.+)$/.exec(raw);
    if (b) {
      const indent = b[1]!.replace(/\t/g, '  ').length;
      const level = maxHeading + 1 + Math.floor(indent / 2);
      const parsed = parseMarkdownNodeMetadata(b[2]!);
      if (parsed.text) items.push({ level, node: { data: parsed.data, children: [] } });
    }
  }

  if (items.length === 0) {
    throw new MindmapCallError('invalid_parameters', 'Markdown 脑图缺少有效的标题（#）或列表节点（-）', '请确认 Markdown 使用标题或列表层级表示脑图节点');
  }

  let root: RawTopicNode;
  const topLevel = items[0]!.level;
  const secondIsDeeper = items.length > 1 && items[1]!.level > topLevel;
  const multipleRoots = items.filter((it) => it.level <= topLevel).length > 1;
  if (!multipleRoots && (items.length === 1 || secondIsDeeper)) {
    root = items[0]!.node;
    const stack: Array<{ level: number; node: RawTopicNode }> = [{ level: topLevel, node: root }];
    for (const item of items.slice(1)) {
      while (stack.length > 1 && stack[stack.length - 1]!.level >= item.level) stack.pop();
      stack[stack.length - 1]!.node.children.push(item.node);
      stack.push(item);
    }
  } else {
    root = { data: { text: 'Markdown 脑图' }, children: [] };
    const stack: Array<{ level: number; node: RawTopicNode }> = [{ level: 0, node: root }];
    for (const item of items) {
      while (stack.length > 1 && stack[stack.length - 1]!.level >= item.level) stack.pop();
      stack[stack.length - 1]!.node.children.push(item.node);
      stack.push(item);
    }
  }

  const kmBytes = Buffer.from(JSON.stringify({ root, source_format: 'markdown' }), 'utf8');
  const parsed = kityminderParser.parse(kmBytes);
  return {
    model: parsed.model,
    raw_sha256: sha256Hex(bytes),
    kityminder_bytes: kmBytes,
    kityminder_sha256: sha256Hex(kmBytes),
  };
}

function addUnique(set: Set<string>, value: string): void {
  const trimmed = value.trim();
  if (trimmed.length > 0 && set.size < 200) set.add(trimmed);
}

export function extractMindmapClues(model: unknown, report?: ReadMindmapReport): MindmapClues {
  const defects = new Set<string>();
  const stories = new Set<string>();
  const products = new Set<string>();
  const commands = new Set<string>();

  const inspectText = (text: string) => {
    for (const m of text.matchAll(/\b(?:BUG|DTS|DEFECT)[-_]?\d+[A-Za-z0-9_-]*\b/gi)) addUnique(defects, m[0]);
    for (const m of text.matchAll(/(?:缺陷|BUG)[#：:\s]+([A-Za-z0-9][A-Za-z0-9_-]{1,63})/gi)) addUnique(defects, m[1]!);
    for (const m of text.matchAll(/\b(?:STORY|US|REQ|IR|AR|SR)[-_]?\d+[A-Za-z0-9_-]*\b/gi)) addUnique(stories, m[0]);
    for (const m of text.matchAll(/(?:需求|STORY)[#：:\s]+([A-Za-z0-9][A-Za-z0-9_-]{1,63})/gi)) addUnique(stories, m[1]!);
    for (const m of text.matchAll(/(?:产品|product)[：:=]\s*([A-Za-z0-9_.\u4e00-\u9fff-]{1,64})/gi)) addUnique(products, m[1]!);
    for (const m of text.matchAll(/`([a-zA-Z][a-zA-Z0-9_-]*(?:\s+[a-zA-Z0-9_.-]+){0,3})`/g)) addUnique(commands, m[1]!);
  };

  if (isRecord(model) && Array.isArray(model.nodes)) {
    for (const node of model.nodes) {
      if (!isRecord(node)) continue;
      if (typeof node.text === 'string') inspectText(node.text);
      if (isRecord(node.data)) {
        if (typeof node.data.note === 'string') inspectText(node.data.note);
        if (Array.isArray(node.data.resource)) {
          for (const tag of node.data.resource) if (typeof tag === 'string') inspectText(tag);
        }
      }
    }
  }
  if (report) {
    for (const c of report.cases) {
      for (const atom of c.atoms) {
        if (atom.kind === 'action') {
          const line = atom.content.trim();
          const cmd = /^([a-zA-Z][a-zA-Z0-9_-]*(?:\s+[a-zA-Z0-9_-]+){1,2})\b/.exec(line);
          if (cmd) addUnique(commands, cmd[1]!);
        }
      }
    }
  }
  return {
    defects: [...defects],
    stories: [...stories],
    products: [...products],
    commands: [...commands],
  };
}

export function detectMindmapFormat(bytes: Uint8Array, hint?: MindmapFormatOption, filename?: string): MindmapSourceFormat {
  if (hint && hint !== 'auto') return hint;
  const lower = filename?.toLowerCase() ?? '';
  if (lower.endsWith('.xmind') || isZipSignature(bytes)) return 'xmind';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'markdown';
  if (lower.endsWith('.km') || lower.endsWith('.km.json')) return 'kityminder';
  let text = '';
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new MindmapCallError('invalid_parameters', '无法识别脑图格式：既不是有效 ZIP，也不是完整 UTF-8 文本', '请提供 .json/.km、.xmind 或 Markdown 脑图文件');
  }
  const stripped = text.startsWith('\uffff\ufeff') || text.startsWith('\uffff\uffff') ? text.slice(2).trimStart() : text.trimStart();
  if (stripped.startsWith('{') || stripped.startsWith('[')) return 'kityminder';
  if (/^\s*(?:#{1,6}\s+|(?:[-*+]|\d+\.)\s+)/m.test(text)) return 'markdown';
  return 'kityminder';
}

export function readMindmapDocumentBytes(
  bytes: Uint8Array,
  opts: {
    format?: MindmapFormatOption;
    filename?: string;
    external?: string | null;
    rule?: CaseRule;
    depths?: number[];
    autoidPattern?: string;
    autoid?: string;
  } = {},
): ReadMindmapDocumentResult {
  const format = detectMindmapFormat(bytes, opts.format, opts.filename);
  const beforeSha = sha256Hex(bytes);
  let model: KityMinderModel;
  let afterSha: string;
  let normalizedBytes: Uint8Array;
  let transformations: string[];

  if (format === 'kityminder') {
    const norm = normalizeMindmap(bytes, MAX_XMIND_ZIP_BYTES);
    try {
      model = kityminderParser.parse(norm.bytes).model;
    } catch (error) {
      throw new MindmapCallError(
        'invalid_parameters',
        error instanceof Error ? error.message : String(error),
        '从敏捷平台或客户端重新导出完整 KityMinder 脑图后重试',
      );
    }
    afterSha = norm.after_sha256;
    normalizedBytes = norm.bytes;
    transformations = norm.transformations;
  } else if (format === 'xmind') {
    const parsed = parseXmindBytes(bytes);
    model = parsed.model;
    afterSha = parsed.kityminder_sha256;
    normalizedBytes = parsed.kityminder_bytes;
    transformations = [
      `XMind（${parsed.sheets.length} 张画布）转换为统一 KityMinder 树结构`,
    ];
  } else {
    const parsed = parseMarkdownMindmap(bytes);
    model = parsed.model;
    afterSha = parsed.kityminder_sha256;
    normalizedBytes = parsed.kityminder_bytes;
    transformations = ['Markdown 大纲转换为统一 KityMinder 树结构'];
  }

  if (opts.autoidPattern !== undefined) {
    try {
      new RegExp(opts.autoidPattern, 'u');
    } catch {
      throw new MindmapCallError('invalid_parameters', `autoid_pattern 不是有效正则表达式：${opts.autoidPattern}`, '请传入合法的有锚点正则表达式后重试');
    }
  }

  const fullReport = readMindmapCases({
    model,
    sha256: afterSha,
    external: opts.external ?? null,
    rule: opts.rule,
    depths: opts.depths,
    autoid_pattern: opts.autoidPattern,
    autoid: opts.autoid,
  });
  const clues = extractMindmapClues(model, fullReport);
  const { structure: _omit, ...publicReport } = fullReport;

  return {
    ...publicReport,
    source_format: format,
    platform_enrichment: { ...clues, manuals_checked: [] },
    normalization: { before_sha256: beforeSha, after_sha256: afterSha, transformations },
    normalized_bytes: normalizedBytes,
  };
}
