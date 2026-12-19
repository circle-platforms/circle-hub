// All controls are read-only confirmations; the console never executes permanent member deletion.
import { commandBlock } from './presentation.ts';
import {assetHandoverLines,deletionCheck,deletionRetryCommand,DELETION_EFFECT_GROUPS,handoverLines} from '../member-deletion.ts';
import {RecordsError} from '../../records/api.ts';
import type {MemberDeletionBody} from '../../../contracts/src/spaces.ts';
import type { PageContext } from './context.ts';
import { size } from './format.ts';
import {html,definitions,code,type Html} from './html.ts';
import { notice } from './components.ts';
import {dialog,technical,actionLink,tooltip} from './presentation.ts';
import { BASE } from 'circle-design/base';
import { listClass } from 'circle-design/components/list-row';
export const deletionDialogId='delete-member-confirm';
function manifestSummary(manifest:string,c:MemberDeletionBody['counts']):Html{
 return technical(html`${definitions([['记录',c.records],['载荷',c.payloads],['原件',c.objects],['来源确认',c.attributions],['归档登记',c.archives],['私人版本',c.private_versions]])}${code(manifest)}`,'查看清除清单摘要');
}
export async function memberDeletionDialog(ctx:PageContext,member:string,handoverTo?:string):Promise<Html>{
 try{
  const check=await deletionCheck(ctx.deps.records,ctx.principal,member,handoverTo===undefined?undefined:{handoverTo}),c=check.preview.scope_counts;
  const categories=[['知识',c.knowledge],['记忆',c.memory],['原文',c.originals],['来源确认',c.attributions],['归档的原文',c.archived_originals],['机器人私聊附件',`${check.preview.bot_files.count} 份（${size(check.preview.bot_files.bytes)}）`]];
  const handover=check.preview.handover,toId=handover?.to??check.preview.handover_to??null,to=toId?await ctx.userName(toId):null,lines=[...handoverLines(check.preview),...assetHandoverLines(check.preview)];
  const receiverNote=toId===ctx.principal.id?'执行删除的管理员':check.preview.handover_source==='explicit'?'指定的接收管理员':'最早在职管理员';
  const transfer=html`<section class="hub-stack" data-deletion-handover><h3>${tooltip('转给管理员的私人工作流与 skill','按版本计数；原清单、文件和检查报告原样追加到管理员的私人空间，分享不随之转移。')}</h3><p>${to?html`接收人：${to}（${receiverNote}）`:handover?'不转移':'未记录'}</p>${lines.length?html`<ul class="${listClass({ lines: true })}">${lines.map(line=>html`<li>${line}</li>`)}</ul>`:html`<p class="${BASE.meta}">该用户没有私人工作流或 skill。</p>`}</section>`;
  const effects=html`<div data-deletion-effects>${DELETION_EFFECT_GROUPS.map(group=>html`<section class="hub-stack"><h3>${group.title}</h3><ul class="${listClass({ lines: true })}">${group.items.map(item=>html`<li>${item}</li>`)}</ul></section>`)}</div>`;
  return dialog(deletionDialogId,'预览永久删除的影响',html`${notice(html`此页只预览影响，不会删除任何内容；执行下方命令才会删除，且不可撤销。`)}${effects}<p>${tooltip('清除范围','数量包括此前保存的版本；原文按采集次数计数。公共空间独立持有的副本保留，任务引用过的私人知识原文一并清除。')}</p><div data-deletion-scope>${definitions(categories.map(([label,count])=>[String(label),count] as const),{wide:true})}</div>${transfer}<p>在运行 Hub 的服务器上执行下列命令完成删除；内容变化后须重新检查。</p>${manifestSummary(check.preview.purge_manifest,check.preview.counts)}${commandBlock(check.command,{selectAll:true})}`);
 }catch(error){if(!(error instanceof RecordsError))throw error;return dialog(deletionDialogId,'删除检查有错误',html`<p role="alert">${error.message}</p><p>尚未删除用户；修正后重新检查。</p>`,actionLink('/console/team/'+member+'?deletion=preview#'+deletionDialogId,'重新检查'));}
}
export async function memberDeletionProgress(ctx:PageContext,member:string):Promise<Html>{
 const progress=await ctx.deps.records.memberDeletions?.status(ctx.principal,member);if(!progress)return html`<p>删除进度暂不可读</p>`;
 return html`<p>${progress.result?'私人内容已清除；公共空间内容及合法冻结副本保留。':'等待清除中。账户已永久停用；存储清理尚未完成，不能报告删除完成。'}</p>${manifestSummary(progress.intent.purge_manifest,progress.intent.counts)}${progress.result?technical(code(progress.result.record),'查看删除记录摘要'):html`<p>修复存储后，由仍启用的管理员重试同一操作。</p>${commandBlock(deletionRetryCommand(member,progress.intent.operation_id))}`}`;
}
