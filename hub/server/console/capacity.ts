// HTML wrappers keep exact-byte evidence while every visible size shares the server formatter.
import {html,asChild,fromDesign,tipId,type Html} from './html.ts';
import { tip } from 'circle-design/components/tooltip';
import { meter } from 'circle-design/components/meter';
import { errorLine } from './components.ts';
import {formatCapacity,exactBytes,capacityFailure} from '../capacity.ts';
import type {CapacityUsage} from '../../knowledge/api.ts';
import type {KnowledgeSpaceKind} from '../../../contracts/generated/vocabulary.ts';
export const capacitySize=(bytes:number):Html=>fromDesign(tip({ start: true, id: tipId(exactBytes(bytes)), className: 'hub-capacity-value', label: formatCapacity(bytes), text: exactBytes(bytes) }));
export const capacityScope='用于容量限额计算的内容大小：知识、原文及其版本记录与记忆版本记录；不代表磁盘占用，不包含工作流或 skill 文件、同步暂存和索引。撤回或停用不释放仍保留的版本记录容量。';
/**
 * Capacity where it stands on its own (the library's meter): its name, with the scope in the name's tooltip; used of the
 * limit, each size with its exact bytes; the bar; what is left, or past the limit by how much in the failure colour.
 * Facts only (decision 220): no reminder near the limit and no advice past it, since a refused save keeps its draft and
 * the refusal (capacityError()) says what to do. Capacity inside a sentence stays capacitySummary().
 */
export function capacityMeter(usage:CapacityUsage,space:KnowledgeSpaceKind):Html{
 const name=space==='team'?'公共空间容量':'私人空间容量',over=usage.over>0;
 const words=`已用 ${formatCapacity(usage.used)}，上限 ${formatCapacity(usage.limit)}`;
 return fromDesign(meter({
  label:tip({ start: true, id: tipId(capacityScope), label: name, text: capacityScope }),name,
  value:asChild(html`已用 <b>${capacitySize(usage.used)}</b> / 上限 ${capacitySize(usage.limit)}`),
  used:usage.used,max:usage.limit,state:over?'over':undefined,
  valueText:over?`${words}，已超出 ${formatCapacity(usage.over)}`:words,
  note:asChild(over?html`已超出 ${capacitySize(usage.over)}`:html`剩余 ${capacitySize(usage.remaining)}`),
 }));
}
export function capacitySummary(usage:CapacityUsage):Html{return html`<span title="${capacityScope}">已用 ${capacitySize(usage.used)} / 上限 ${capacitySize(usage.limit)} · 剩余 ${capacitySize(usage.remaining)}${usage.over?html` · 已超出 ${capacitySize(usage.over)}`:''}</span>`;}
export function capacityError(error:unknown):Html|null{const facts=capacityFailure(error);return facts?html`<div class="hub-stack">${errorLine(facts.space==='team'?'公共空间容量不足':'私人空间容量不足')}<p>${capacitySummary(facts)}</p><p>本次新增 ${capacitySize(facts.requested)}</p><p>请联系管理员调整容量后重试。撤回或停用内容不会释放版本记录占用。</p></div>`:null;}
