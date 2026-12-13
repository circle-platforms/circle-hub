// HTML wrappers keep exact-byte evidence while every visible size shares the server formatter.
import {html,asChild,fromDesign,tipId,type Html} from './html.ts';
import { tip } from 'circle-design/components/tooltip';
import { meter } from 'circle-design/components/meter';
import { errorLine } from './components.ts';
import {formatCapacity,exactBytes,capacityFailure} from '../capacity.ts';
import type {CapacityUsage} from '../../knowledge/api.ts';
import type {KnowledgeSpaceKind} from '../../../contracts/generated/vocabulary.ts';
export const capacitySize=(bytes:number):Html=>fromDesign(tip({ start: true, id: tipId(exactBytes(bytes)), className: 'hub-capacity-value', label: formatCapacity(bytes), text: exactBytes(bytes) }));
export const capacityScope='用于容量限额计算的内容大小：知识、原文及其版本记录与记忆版本记录；不代表磁盘占用，不包含工作流或技能文件、同步暂存和索引。撤回或停用不释放仍保留的版本记录容量。';
/**
 * Capacity where it stands on its own (the library's meter): its name, with the scope in the name's tooltip; used of the
 * limit, each size with its exact bytes; the bar with the reminder line at 80 %; what is left. From 80 % of the limit on
 * it says 即将超额 in the notice colour, past the limit by how much and what that means in the failure colour. Capacity
 * inside a sentence stays capacitySummary().
 */
export function capacityMeter(usage:CapacityUsage,space:KnowledgeSpaceKind):Html{
 const name=space==='team'?'公共空间容量':'私人空间容量',over=usage.over>0,near=!over&&usage.used>=usage.limit*0.8;
 const words=`已用 ${formatCapacity(usage.used)}，上限 ${formatCapacity(usage.limit)}`;
 return fromDesign(meter({
  label:tip({ start: true, id: tipId(capacityScope), label: name, text: capacityScope }),name,
  value:asChild(html`已用 <b>${capacitySize(usage.used)}</b> / 上限 ${capacitySize(usage.limit)}`),
  used:usage.used,max:usage.limit,mark:over?undefined:0.8,state:over?'over':near?'near':undefined,
  valueText:over?`${words}，已超出 ${formatCapacity(usage.over)}`:near?`${words}，即将超额`:words,
  note:asChild(over?html`已超出 ${capacitySize(usage.over)} · 新增内容暂停，已有内容保留。请联系管理员调整容量后重试。`:near?html`即将超额：剩余 ${capacitySize(usage.remaining)}`:html`剩余 ${capacitySize(usage.remaining)}`),
 }));
}
export function capacitySummary(usage:CapacityUsage):Html{return html`<span title="${capacityScope}">已用 ${capacitySize(usage.used)} / 上限 ${capacitySize(usage.limit)} · 剩余 ${capacitySize(usage.remaining)}${usage.over?html` · 已超出 ${capacitySize(usage.over)}`:''}</span>`;}
export function capacityError(error:unknown):Html|null{const facts=capacityFailure(error);return facts?html`<div class="hub-stack">${errorLine(facts.space==='team'?'公共空间容量不足':'私人空间容量不足')}<p>${capacitySummary(facts)}</p><p>本次新增 ${capacitySize(facts.requested)}</p><p>请联系管理员调整容量后重试。撤回或停用内容不会释放版本记录占用。</p></div>`:null;}
