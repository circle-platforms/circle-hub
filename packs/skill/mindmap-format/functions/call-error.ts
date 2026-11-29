import { createHash } from 'node:crypto';
import { labelOf, type CallErrorCategory as CallCategory } from './generated/vocabulary.ts';

export type { CallCategory };
const isRecord = (v: unknown): v is { [k: string]: unknown } => typeof v === 'object' && v !== null && !Array.isArray(v);
const sha256Hex = (v: Uint8Array | string) => createHash('sha256').update(v).digest('hex');
const sentence = (t: string) => t.trim().replace(/[。.!！?？;；]+$/u, '') + '。';
export const formatMindmapError = (c: CallCategory, fact: string, next: string) => `${labelOf('call_error_category', c)}：${sentence(fact)}${sentence(next)}`;

export class MindmapCallError extends Error {
  readonly category: CallCategory; readonly fact: string; readonly next_action: string;
  constructor(category: CallCategory, fact: string, next_action: string) {
    super(formatMindmapError(category, fact, next_action));
    this.name = 'MindmapCallError'; this.category = category; this.fact = fact; this.next_action = next_action;
  }
}

export function normalizeMindmap(bytes: Uint8Array, maxBytes?: number): { bytes: Uint8Array; before_sha256: string; after_sha256: string; transformations: string[] } {
  if (maxBytes !== undefined && bytes.length > maxBytes) throw new MindmapCallError('invalid_parameters', `脑图文件超过 ${Math.floor(maxBytes / (1024 * 1024))} MiB 上限`, '请提供上限以内的完整单份脑图后重试');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { throw new MindmapCallError('invalid_parameters', '脑图不是完整 UTF-8，不作猜测修复', '重新导出完整 UTF-8 脑图后再规整，不手改或猜补无效字节'); }
  const transformations: string[] = [];
  if (text.startsWith('\uffff\ufeff')) { text = text.slice(2); transformations.push('删除 KityMinder 导出文件头 U+FFFF U+FEFF'); }
  else if (text.startsWith('\uffff\uffff')) { text = text.slice(2); transformations.push('删除文件头两个 U+FFFF'); }
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new MindmapCallError('invalid_parameters', '脑图不是有效 JSON；只允许声明的两种规整', '重新导出有效 JSON；仅支持移除已声明文件头和单元素外层数组'); }
  if (Array.isArray(value)) {
    if (value.length !== 1 || !isRecord(value[0])) throw new MindmapCallError('invalid_parameters', '脑图外层数组必须恰好一个对象', '提供单个脑图对象，或只含该对象的单元素数组后重试');
    const element = text.trim().slice(1, -1).trim();
    if (isRecord(value[0].root)) { text = element; value = value[0]; } else { text = `{"root":${element}}`; value = { root: value[0] }; }
    transformations.push('单元素数组改为 root 对象，元素原文不重写');
  }
  if (!isRecord(value) || !isRecord(value.root) || !isRecord(value.root.data) || (value.root.children !== undefined && !Array.isArray(value.root.children))) throw new MindmapCallError('invalid_parameters', '规整后不是 KityMinder 的 {root:{data,children}} 形状', '提供包含 root.data 对象及可选 children 数组的原始脑图后重试');
  const out = Buffer.from(text, 'utf8');
  return { bytes: out, before_sha256: sha256Hex(bytes), after_sha256: sha256Hex(out), transformations };
}
